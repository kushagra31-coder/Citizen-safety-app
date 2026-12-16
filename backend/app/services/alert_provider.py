import json
import logging
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol
from uuid import UUID

import httpx
import jwt

from app.core.config import settings

logger = logging.getLogger(__name__)

FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token"


class AlertProvider(Protocol):
    def deliver(self, delivery_id: UUID, incident_id: UUID, guardian_id: UUID) -> str: ...
    def send_custom_push(
        self, guardian_id: str, title: str, body: str, data: dict[str, str] | None = None
    ) -> int: ...


class MockAlertProvider:
    """Local demo provider. Acceptance is simulated; no notification leaves the backend."""

    def deliver(self, delivery_id: UUID, incident_id: UUID, guardian_id: UUID) -> str:
        return f"mock:{delivery_id}"

    def send_custom_push(
        self, guardian_id: str, title: str, body: str, data: dict[str, str] | None = None
    ) -> int:
        return 1


def _load_service_account(
    service_account_json: str | None = None,
    service_account_file: str | None = None,
) -> dict[str, Any]:
    raw_json = service_account_json or settings.FCM_SERVICE_ACCOUNT_JSON
    file_path = service_account_file or settings.FCM_SERVICE_ACCOUNT_FILE

    if raw_json:
        info = json.loads(raw_json)
    elif file_path:
        info = json.loads(Path(file_path).read_text(encoding="utf-8"))
    else:
        raise RuntimeError("FCM_NOT_CONFIGURED")

    for required in ("client_email", "private_key"):
        if not info.get(required):
            raise RuntimeError(f"FCM_INVALID_SERVICE_ACCOUNT:{required}")
    return info


class FcmAlertProvider:
    """
    Firebase Cloud Messaging HTTP v1 adapter.

    Uses a backend-only Google service account to mint short-lived OAuth2 tokens
    and dispatches high-priority push notifications to a guardian's active devices.
    """

    def __init__(
        self,
        db: Any,
        owner_id: str,
        project_id: str | None = None,
        service_account_json: str | None = None,
        service_account_file: str | None = None,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._db = db
        self._owner_id = owner_id
        self._service_account = _load_service_account(service_account_json, service_account_file)
        self._project_id = project_id or self._service_account.get("project_id") or settings.FCM_PROJECT_ID
        if not self._project_id:
            raise RuntimeError("FCM_PROJECT_ID_MISSING")
        self._http_client = http_client
        self._cached_access_token: str | None = None
        self._token_expires_at: float = 0.0

    def _get_access_token(self) -> str:
        now = time.time()
        if self._cached_access_token and now < self._token_expires_at - 60:
            return self._cached_access_token

        token_uri = self._service_account.get("token_uri") or GOOGLE_TOKEN_URI
        assertion = jwt.encode(
            {
                "iss": self._service_account["client_email"],
                "scope": FCM_SCOPE,
                "aud": token_uri,
                "iat": int(now),
                "exp": int(now) + 3600,
            },
            self._service_account["private_key"],
            algorithm="RS256",
        )

        def _exchange(client: httpx.Client) -> dict[str, Any]:
            resp = client.post(
                token_uri,
                data={
                    "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                    "assertion": assertion,
                },
                timeout=10.0,
            )
            resp.raise_for_status()
            return resp.json()

        if self._http_client is not None:
            payload = _exchange(self._http_client)
        else:
            with httpx.Client() as client:
                payload = _exchange(client)

        access_token = payload.get("access_token")
        if not access_token:
            raise RuntimeError("FCM_OAUTH_NO_TOKEN")
        expires_in = int(payload.get("expires_in", 3600))
        self._cached_access_token = access_token
        self._token_expires_at = now + expires_in
        return access_token

    @staticmethod
    def _is_unregistered_response(resp: httpx.Response) -> bool:
        if resp.status_code == 404:
            return True
        if resp.status_code == 400:
            try:
                body = resp.json()
            except ValueError:
                return False
            details = body.get("error", {}).get("details", [])
            for item in details:
                if item.get("errorCode") == "UNREGISTERED":
                    return True
        return False

    def _send_to_token(
        self,
        client: httpx.Client,
        access_token: str,
        fcm_token: str,
        delivery_id: UUID,
        incident_id: UUID,
        guardian_id: UUID,
    ) -> httpx.Response:
        url = f"https://fcm.googleapis.com/v1/projects/{self._project_id}/messages:send"
        message = {
            "message": {
                "token": fcm_token,
                "notification": {
                    "title": "🚨 Citizen Safety SOS Alert",
                    "body": "A linked user triggered an emergency alert. Open Citizen Safety to view live location and acknowledge.",
                },
                "data": {
                    "type": "sos_incident",
                    "incident_id": str(incident_id),
                    "delivery_id": str(delivery_id),
                    "guardian_id": str(guardian_id),
                },
                "android": {
                    "priority": "HIGH",
                    "notification": {
                        "channel_id": "sos_alerts",
                        "sound": "default",
                    },
                },
            }
        }
        return client.post(
            url,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
            },
            json=message,
            timeout=10.0,
        )

    def deliver(self, delivery_id: UUID, incident_id: UUID, guardian_id: UUID) -> str:
        token_result = self._db.rpc(
            "get_guardian_push_tokens",
            {"p_owner_id": self._owner_id, "p_guardian_id": str(guardian_id)},
        ).execute()
        devices = token_result.data or []
        if not devices:
            raise RuntimeError("NO_ACTIVE_DEVICE_TOKENS")

        access_token = self._get_access_token()
        accepted_refs: list[str] = []

        def _dispatch(client: httpx.Client) -> None:
            for dev in devices:
                fcm_token = dev.get("fcm_token")
                device_id = dev.get("device_id")
                if not fcm_token:
                    continue
                resp = self._send_to_token(client, access_token, fcm_token, delivery_id, incident_id, guardian_id)
                if 200 <= resp.status_code < 300:
                    data = resp.json()
                    msg_name = data.get("name") or f"{delivery_id}"
                    accepted_refs.append(f"fcm:{msg_name}")
                elif self._is_unregistered_response(resp) and device_id:
                    try:
                        self._db.rpc(
                            "revoke_stale_push_token",
                            {
                                "p_owner_id": self._owner_id,
                                "p_guardian_id": str(guardian_id),
                                "p_device_id": str(device_id),
                            },
                        ).execute()
                    except Exception as exc:  # noqa: BLE001 - best-effort stale token cleanup.
                        logger.warning("fcm_stale_revoke_failed device_id=%s error_type=%s", device_id, type(exc).__name__)
                else:
                    logger.warning(
                        "fcm_send_rejected status=%s incident_id=%s guardian_id=%s",
                        resp.status_code,
                        incident_id,
                        guardian_id,
                    )

        if self._http_client is not None:
            _dispatch(self._http_client)
        else:
            with httpx.Client() as client:
                _dispatch(client)

        if not accepted_refs:
            raise RuntimeError("FCM_DELIVERY_FAILED")
        return accepted_refs[0]

    def send_custom_push(
        self, guardian_id: str, title: str, body: str, data: dict[str, str] | None = None
    ) -> int:
        """Send an informational notification (e.g. Safe Journey update) to a linked guardian's active devices."""
        token_result = self._db.rpc(
            "get_guardian_push_tokens",
            {"p_owner_id": self._owner_id, "p_guardian_id": str(guardian_id)},
        ).execute()
        devices = token_result.data or []
        if not devices:
            return 0

        access_token = self._get_access_token()
        url = f"https://fcm.googleapis.com/v1/projects/{self._project_id}/messages:send"
        sent = 0

        def _dispatch(client: httpx.Client) -> None:
            nonlocal sent
            for dev in devices:
                fcm_token = dev.get("fcm_token")
                if not fcm_token:
                    continue
                resp = client.post(
                    url,
                    headers={"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"},
                    json={
                        "message": {
                            "token": fcm_token,
                            "notification": {"title": title, "body": body},
                            "data": data or {},
                            "android": {
                                "priority": "HIGH",
                                "notification": {"channel_id": "sos_alerts", "sound": "default"},
                            },
                        }
                    },
                    timeout=10.0,
                )
                if 200 <= resp.status_code < 300:
                    sent += 1

        if self._http_client is not None:
            _dispatch(self._http_client)
        else:
            with httpx.Client() as client:
                _dispatch(client)
        return sent


def get_alert_provider(db: Any = None, owner_id: str | None = None) -> AlertProvider:
    """Return configured alert provider (mock by default, or FCM HTTP v1 when enabled)."""
    if settings.ALERT_PROVIDER == "fcm":
        if db is None or not owner_id:
            raise RuntimeError("FCM_PROVIDER_REQUIRES_DB_AND_OWNER")
        return FcmAlertProvider(db=db, owner_id=owner_id)
    return MockAlertProvider()


def deliver_queued_incident_alerts(db, incident_id: str, owner_id: str, provider: AlertProvider) -> None:
    """Deliver due jobs in priority order; a failed delivery never changes the incident."""
    rows = db.table("alert_deliveries").select(
        "id,guardian_id,state,next_attempt_at,attempt_count"
    ).eq("incident_id", incident_id).in_("state", ["queued", "provider_failed"]).order("stage").execute().data
    for row in rows:
        retry_at = row.get("next_attempt_at")
        if row.get("attempt_count", 0) >= 5 or (retry_at and datetime.fromisoformat(retry_at) > datetime.now(UTC)):
            continue
        try:
            provider_ref = provider.deliver(UUID(row["id"]), UUID(incident_id), UUID(row["guardian_id"]))
            db.rpc("record_incident_alert_result", {
                "p_delivery_id": row["id"], "p_owner_id": owner_id, "p_provider_ref": provider_ref,
            }).execute()
        except Exception as exc:  # noqa: BLE001 - provider adapters expose transport-specific failures.
            logger.error("alert_delivery_failed incident_id=%s error_type=%s", incident_id, type(exc).__name__)
            try:
                db.rpc("record_incident_alert_failure", {
                    "p_delivery_id": row["id"], "p_owner_id": owner_id,
                }).execute()
            except Exception as record_exc:  # noqa: BLE001 - keep other deliveries isolated.
                logger.error("alert_failure_record_failed incident_id=%s error_type=%s", incident_id, type(record_exc).__name__)
