import json
import logging
import re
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


# ---------------------------------------------------------------------------
# Tier-1 Server SMS Provider Abstraction (mock default; India DLT + Twilio adapters)
# ---------------------------------------------------------------------------

def _normalize_e164_phone(raw: str) -> str:
    trimmed = (raw or "").strip()
    digits = re.sub(r"\D", "", trimmed)
    if len(digits) < 8:
        return ""
    if trimmed.startswith("+"):
        return f"+{digits}"
    if len(digits) == 11 and digits.startswith("0"):
        return f"+91{digits[1:]}"
    if len(digits) == 10:
        return f"+91{digits}"
    return f"+{digits}"


def _indian_10_digit_or_full(raw: str) -> str:
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 12 and digits.startswith("91"):
        return digits[2:]
    if len(digits) >= 10:
        return digits[-10:] if digits.startswith("91") and len(digits) == 12 else digits
    return digits


class ServerSmsProvider(Protocol):
    provider_name: str
    is_mock: bool

    def send_sms(
        self,
        phone_number: str,
        message: str,
        incident_id: UUID,
        guardian_id: UUID,
        template_vars: dict[str, str] | None = None,
    ) -> str: ...


def _post_with_optional_client(
    http_client: httpx.Client | None,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    json_body: dict[str, Any] | None = None,
    form_data: dict[str, str] | None = None,
    auth: tuple[str, str] | None = None,
) -> httpx.Response:
    """Shared HTTP POST helper supporting an injected httpx.Client for deterministic unit tests."""
    kwargs: dict[str, Any] = {"timeout": 10.0}
    if headers is not None:
        kwargs["headers"] = headers
    if json_body is not None:
        kwargs["json"] = json_body
    if form_data is not None:
        kwargs["data"] = form_data
    if auth is not None:
        kwargs["auth"] = auth

    if http_client is not None:
        return http_client.post(url, **kwargs)
    with httpx.Client() as client:
        return client.post(url, **kwargs)


class MockSmsProvider:
    """Default local/test SMS provider. Makes zero network calls and incurs zero cost."""

    provider_name = "mock"
    is_mock = True

    def send_sms(
        self,
        phone_number: str,
        message: str,
        incident_id: UUID,
        guardian_id: UUID,
        template_vars: dict[str, str] | None = None,
    ) -> str:
        return f"mock_sms:{incident_id}:{guardian_id}"


class Fast2SmsProvider:
    """
    India DLT Transactional / Service-Implicit SMS adapter (https://www.fast2sms.com/dev/bulkV2).
    Requires TRAI DLT entity/template ID + FAST2SMS_API_KEY (~₹0.11-₹0.25/SMS + 18% GST).
    """

    provider_name = "fast2sms"
    is_mock = False
    ENDPOINT = "https://www.fast2sms.com/dev/bulkV2"

    def __init__(
        self,
        api_key: str | None = None,
        sender_id: str | None = None,
        template_id: str | None = None,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._api_key = (api_key or settings.FAST2SMS_API_KEY or "").strip()
        self._sender_id = (sender_id or settings.FAST2SMS_SENDER_ID or "").strip()
        self._template_id = (template_id or settings.FAST2SMS_TEMPLATE_ID or "").strip()
        self._http_client = http_client
        if not self._api_key:
            raise RuntimeError("FAST2SMS_NOT_CONFIGURED")

    def send_sms(
        self,
        phone_number: str,
        message: str,
        incident_id: UUID,
        guardian_id: UUID,
        template_vars: dict[str, str] | None = None,
    ) -> str:
        target = _indian_10_digit_or_full(phone_number)
        if not target:
            raise RuntimeError("INVALID_PHONE_NUMBER")

        headers = {
            "authorization": self._api_key,
            "Content-Type": "application/json",
        }
        if self._template_id and self._sender_id:
            var_vals = "|".join(
                str(v)
                for v in [
                    (template_vars or {}).get("sender", "Citizen Safety user"),
                    (template_vars or {}).get("map_url", message),
                ]
            )
            payload: dict[str, Any] = {
                "route": "dlt",
                "sender_id": self._sender_id,
                "message": self._template_id,
                "variables_values": var_vals,
                "numbers": target,
            }
        else:
            # Non-DLT fallback ("q" route for testing / non-DLT accounts only)
            payload = {
                "route": "q",
                "message": message[:160],
                "numbers": target,
            }

        resp = _post_with_optional_client(
            self._http_client,
            self.ENDPOINT,
            headers=headers,
            json_body=payload,
        )

        if resp.status_code < 200 or resp.status_code >= 300:
            raise RuntimeError(f"FAST2SMS_HTTP_{resp.status_code}")
        data = resp.json() if resp.content else {}
        if data.get("return") is False:
            raise RuntimeError("FAST2SMS_REJECTED")
        req_id = data.get("request_id") or str(incident_id)
        return f"fast2sms:{req_id}"


class Msg91SmsProvider:
    """
    India DLT Flow v5 SMS adapter (https://control.msg91.com/api/v5/flow).
    Requires TRAI DLT approved template ID (~₹0.16-₹0.25/SMS + 18% GST).
    """

    provider_name = "msg91"
    is_mock = False
    ENDPOINT = "https://control.msg91.com/api/v5/flow"

    def __init__(
        self,
        auth_key: str | None = None,
        template_id: str | None = None,
        sender_id: str | None = None,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._auth_key = (auth_key or settings.MSG91_AUTH_KEY or "").strip()
        self._template_id = (template_id or settings.MSG91_TEMPLATE_ID or "").strip()
        self._sender_id = (sender_id or settings.MSG91_SENDER_ID or "").strip()
        self._http_client = http_client
        if not self._auth_key or not self._template_id:
            raise RuntimeError("MSG91_NOT_CONFIGURED")

    def send_sms(
        self,
        phone_number: str,
        message: str,
        incident_id: UUID,
        guardian_id: UUID,
        template_vars: dict[str, str] | None = None,
    ) -> str:
        e164 = _normalize_e164_phone(phone_number)
        mobiles = e164.lstrip("+")
        if not mobiles:
            raise RuntimeError("INVALID_PHONE_NUMBER")

        headers = {"authkey": self._auth_key, "Content-Type": "application/json"}
        recipient_entry: dict[str, Any] = {
            "mobiles": mobiles,
            "var1": (template_vars or {}).get("sender", "Citizen Safety user"),
            "var2": (template_vars or {}).get("map_url", message),
        }
        payload: dict[str, Any] = {
            "template_id": self._template_id,
            "recipients": [recipient_entry],
        }
        if self._sender_id:
            payload["sender"] = self._sender_id

        resp = _post_with_optional_client(
            self._http_client,
            self.ENDPOINT,
            headers=headers,
            json_body=payload,
        )

        if resp.status_code < 200 or resp.status_code >= 300:
            raise RuntimeError(f"MSG91_HTTP_{resp.status_code}")
        data = resp.json() if resp.content else {}
        if data.get("type") == "error":
            raise RuntimeError("MSG91_REJECTED")
        req_id = data.get("request_id") or str(incident_id)
        return f"msg91:{req_id}"


class TwilioSmsProvider:
    """Global Twilio Programmable SMS adapter (requires TWILIO_ACCOUNT_SID/AUTH_TOKEN/FROM_NUMBER)."""

    provider_name = "twilio"
    is_mock = False

    def __init__(
        self,
        account_sid: str | None = None,
        auth_token: str | None = None,
        from_number: str | None = None,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._sid = (account_sid or settings.TWILIO_ACCOUNT_SID or "").strip()
        self._token = (auth_token or settings.TWILIO_AUTH_TOKEN or "").strip()
        self._from_number = (from_number or settings.TWILIO_FROM_NUMBER or "").strip()
        self._http_client = http_client
        if not self._sid or not self._token or not self._from_number:
            raise RuntimeError("TWILIO_NOT_CONFIGURED")

    def send_sms(
        self,
        phone_number: str,
        message: str,
        incident_id: UUID,
        guardian_id: UUID,
        template_vars: dict[str, str] | None = None,
    ) -> str:
        to_e164 = _normalize_e164_phone(phone_number)
        if not to_e164:
            raise RuntimeError("INVALID_PHONE_NUMBER")

        url = f"https://api.twilio.com/2010-04-01/Accounts/{self._sid}/Messages.json"
        form = {"To": to_e164, "From": self._from_number, "Body": message[:320]}
        resp = _post_with_optional_client(
            self._http_client,
            url,
            form_data=form,
            auth=(self._sid, self._token),
        )

        if resp.status_code < 200 or resp.status_code >= 300:
            raise RuntimeError(f"TWILIO_HTTP_{resp.status_code}")
        data = resp.json() if resp.content else {}
        sid = data.get("sid") or str(incident_id)
        return f"twilio:{sid}"


def get_sms_provider(http_client: httpx.Client | None = None) -> ServerSmsProvider:
    """Return configured server SMS provider (mock by default; real provider only via Render env)."""
    choice = settings.SMS_PROVIDER
    if choice == "fast2sms":
        return Fast2SmsProvider(http_client=http_client)
    if choice == "msg91":
        return Msg91SmsProvider(http_client=http_client)
    if choice == "twilio":
        return TwilioSmsProvider(http_client=http_client)
    return MockSmsProvider()


def get_alert_capabilities() -> dict[str, Any]:
    """Return safe, secret-free capability flags for client tier status UI."""
    push_configured = settings.ALERT_PROVIDER == "fcm" and bool(
        settings.FCM_SERVICE_ACCOUNT_JSON or settings.FCM_SERVICE_ACCOUNT_FILE
    )
    sms_provider = settings.SMS_PROVIDER
    sms_configured = False
    if sms_provider == "fast2sms":
        sms_configured = bool(settings.FAST2SMS_API_KEY)
    elif sms_provider == "msg91":
        sms_configured = bool(settings.MSG91_AUTH_KEY and settings.MSG91_TEMPLATE_ID)
    elif sms_provider == "twilio":
        sms_configured = bool(
            settings.TWILIO_ACCOUNT_SID and settings.TWILIO_AUTH_TOKEN and settings.TWILIO_FROM_NUMBER
        )
    return {
        "push_provider": settings.ALERT_PROVIDER,
        "push_configured": push_configured,
        "sms_provider": sms_provider,
        "sms_configured": sms_configured,
    }


def dispatch_server_sms_for_incident(
    db: Any,
    incident: dict[str, Any],
    owner_id: str,
    location: Any = None,
    sms_provider: ServerSmsProvider | None = None,
) -> dict[str, Any]:
    """
    Tier-1 server-side guardian SMS dispatch (no Android SEND_SMS permission needed).
    Queries accepted guardians' phone numbers under the owner's Supabase RLS, formats
    an SOS summary with Google Maps link, and never blocks or rolls back incident creation.
    """
    try:
        provider = sms_provider or get_sms_provider()
    except Exception as exc:  # noqa: BLE001
        logger.warning("server_sms_provider_unavailable error_type=%s", type(exc).__name__)
        return {
            "provider": settings.SMS_PROVIDER,
            "mode": "unconfigured",
            "sent": 0,
            "failed": 0,
            "skipped_reason": type(exc).__name__,
        }

    raw_links = (
        db.table("guardian_links")
        .select("guardian_id,priority")
        .eq("owner_id", owner_id)
        .eq("status", "accepted")
        .is_("revoked_at", "null")
        .order("priority")
        .execute()
        .data
    )
    links = raw_links if isinstance(raw_links, list) else []
    if not links:
        return {
            "provider": provider.provider_name,
            "mode": "mock" if provider.is_mock else "live",
            "sent": 0,
            "failed": 0,
            "skipped_reason": "no_accepted_guardians",
        }

    raw_owner = db.table("profiles").select("display_name").eq("id", owner_id).execute().data
    owner_rows = raw_owner if isinstance(raw_owner, list) else []
    sender_name = (owner_rows[0].get("display_name") if owner_rows else None) or "Citizen Safety user"

    map_url = "GPS pending"
    if location is not None and getattr(location, "latitude", None) is not None and getattr(location, "longitude", None) is not None:
        map_url = f"https://maps.google.com/?q={location.latitude},{location.longitude}"

    message = f"EMERGENCY SOS from {sender_name}. Live location: {map_url}. Open Citizen Safety to acknowledge."
    sent = 0
    failed = 0
    seen_phones: set[str] = set()

    for link in links:
        if not isinstance(link, dict) or not link.get("guardian_id"):
            continue
        guardian_id = str(link["guardian_id"])
        raw_prof = (
            db.table("profiles")
            .select("phone_number")
            .eq("id", guardian_id)
            .execute()
            .data
        )
        prof_rows = raw_prof if isinstance(raw_prof, list) else []
        phone = prof_rows[0].get("phone_number") if prof_rows else None
        if not phone:
            raw_inv = (
                db.table("guardian_invites")
                .select("phone_number")
                .eq("owner_id", owner_id)
                .eq("accepted_by", guardian_id)
                .execute()
                .data
            )
            inv_rows = raw_inv if isinstance(raw_inv, list) else []
            phone = inv_rows[0].get("phone_number") if inv_rows else None

        normalized = _normalize_e164_phone(phone or "")
        if not normalized or normalized in seen_phones:
            continue
        seen_phones.add(normalized)

        try:
            provider.send_sms(
                normalized,
                message,
                UUID(str(incident["id"])),
                UUID(guardian_id),
                template_vars={"sender": sender_name, "map_url": map_url},
            )
            sent += 1
        except Exception as exc:  # noqa: BLE001 - isolate individual SMS failure
            failed += 1
            logger.warning(
                "server_sms_failed incident_id=%s provider=%s error_type=%s",
                incident.get("id"),
                provider.provider_name,
                type(exc).__name__,
            )

    logger.info(
        "server_sms_dispatch incident_id=%s provider=%s mock=%s sent=%s failed=%s",
        incident.get("id"),
        provider.provider_name,
        provider.is_mock,
        sent,
        failed,
    )
    return {
        "provider": provider.provider_name,
        "mode": "mock" if provider.is_mock else "live",
        "sent": sent,
        "failed": failed,
        "skipped_reason": None if seen_phones else "no_guardian_phones",
    }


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
