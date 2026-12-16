"""Tests for devices registration/revocation, FCM HTTP v1 delivery, and migration security."""
import json
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

import httpx
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.security import get_current_user
from app.main import app
from app.services.alert_provider import (
    FcmAlertProvider,
    MockAlertProvider,
    deliver_queued_incident_alerts,
    get_alert_provider,
)

ROOT = Path(__file__).resolve().parents[2]
USER_ID = str(uuid4())
GUARDIAN_ID = str(uuid4())
DEVICE_ID = str(uuid4())
NOW = datetime.now(UTC).isoformat()


def _mock_user(user_id: str):
    def _dep():
        return {"sub": user_id, "role": "authenticated", "_token": "tok"}
    return _dep


def _device_row(**overrides):
    row = {
        "id": DEVICE_ID,
        "user_id": USER_ID,
        "fcm_token": "fcm_device_token_1234567890_abcdef",
        "platform": "android",
        "device_name": "Pixel 8",
        "last_seen_at": NOW,
        "revoked_at": None,
        "created_at": NOW,
        "updated_at": NOW,
    }
    row.update(overrides)
    return row


def _make_db(*, table_rows=None, rpc_data=None):
    db = MagicMock()
    query = MagicMock()
    for method in ("select", "eq", "is_", "order"):
        getattr(query, method).return_value = query
    query.execute.return_value = MagicMock(data=table_rows if table_rows is not None else [])
    db.table.return_value = query

    rpc = MagicMock()
    rpc.execute.return_value = MagicMock(data=rpc_data)
    db.rpc.return_value = rpc
    return db


def _test_service_account_json() -> str:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    return json.dumps({
        "project_id": "citizen-safety-test",
        "client_email": "fcm-sender@citizen-safety-test.iam.gserviceaccount.com",
        "private_key": pem,
        "token_uri": "https://oauth2.googleapis.com/token",
    })


client = TestClient(app)


def test_devices_endpoints_require_authentication():
    saved = app.dependency_overrides.pop(get_current_user, None)
    try:
        assert client.get("/api/v1/devices").status_code in (401, 403)
        assert client.post("/api/v1/devices", json={"fcm_token": "x" * 20}).status_code in (401, 403)
        assert client.delete(f"/api/v1/devices/{DEVICE_ID}").status_code in (401, 403)
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved


def test_register_device_masks_raw_token_and_calls_rpc():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user(USER_ID)
    raw_token = "fcm_device_token_1234567890_abcdef"
    db = _make_db(rpc_data=[_device_row(fcm_token=raw_token)])
    try:
        with patch("app.api.v1.devices.get_supabase_client", return_value=db):
            resp = client.post(
                "/api/v1/devices",
                json={"fcm_token": raw_token, "platform": "android", "device_name": "Pixel 8"},
            )
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert resp.status_code == 201
    body = resp.json()
    assert body["id"] == DEVICE_ID
    assert body["platform"] == "android"
    assert body["token_preview"] == "••••abcdef"
    assert "fcm_token" not in body
    db.rpc.assert_called_once_with(
        "register_device_token",
        {
            "p_user_id": USER_ID,
            "p_fcm_token": raw_token,
            "p_platform": "android",
            "p_device_name": "Pixel 8",
        },
    )


def test_register_device_rejects_short_token_and_invalid_platform():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user(USER_ID)
    try:
        assert client.post("/api/v1/devices", json={"fcm_token": "short"}).status_code == 422
        assert client.post(
            "/api/v1/devices",
            json={"fcm_token": "x" * 24, "platform": "windows_phone"},
        ).status_code == 422
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)


def test_list_and_revoke_devices():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user(USER_ID)
    db_list = _make_db(table_rows=[_device_row()])
    db_revoke = _make_db(rpc_data=[_device_row(revoked_at=NOW)])
    db_missing = _make_db(rpc_data=[])
    try:
        with patch("app.api.v1.devices.get_supabase_client", return_value=db_list):
            list_resp = client.get("/api/v1/devices")
        with patch("app.api.v1.devices.get_supabase_client", return_value=db_revoke):
            del_resp = client.delete(f"/api/v1/devices/{DEVICE_ID}")
        with patch("app.api.v1.devices.get_supabase_client", return_value=db_missing):
            missing_resp = client.delete(f"/api/v1/devices/{DEVICE_ID}")
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert list_resp.status_code == 200
    assert len(list_resp.json()["items"]) == 1
    assert list_resp.json()["items"][0]["token_preview"] == "••••abcdef"

    assert del_resp.status_code == 200
    assert del_resp.json()["revoked_at"] is not None
    assert missing_resp.status_code == 404


def test_fcm_provider_delivers_high_priority_push_and_caches_oauth_token():
    requests_seen: list[tuple[str, dict | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == "https://oauth2.googleapis.com/token":
            requests_seen.append(("oauth", None))
            return httpx.Response(200, json={"access_token": "ya29.test-token", "expires_in": 3600})
        body = json.loads(request.content.decode("utf-8"))
        requests_seen.append((str(request.url), body))
        return httpx.Response(200, json={"name": "projects/citizen-safety-test/messages/msg-1"})

    db = MagicMock()
    db.rpc.return_value.execute.return_value = MagicMock(
        data=[{"device_id": DEVICE_ID, "fcm_token": "fcm_guardian_token_123456", "platform": "android"}]
    )

    with httpx.Client(transport=httpx.MockTransport(handler)) as http_client:
        provider = FcmAlertProvider(
            db=db,
            owner_id=USER_ID,
            service_account_json=_test_service_account_json(),
            http_client=http_client,
        )
        delivery_id, incident_id, guardian_id = uuid4(), uuid4(), uuid4()
        ref1 = provider.deliver(delivery_id, incident_id, guardian_id)
        ref2 = provider.deliver(uuid4(), incident_id, guardian_id)

    assert ref1 == "fcm:projects/citizen-safety-test/messages/msg-1"
    assert ref2 == "fcm:projects/citizen-safety-test/messages/msg-1"
    # OAuth2 token is cached across both deliveries
    assert [tag for tag, _ in requests_seen].count("oauth") == 1
    fcm_url, payload = requests_seen[1]
    assert fcm_url == "https://fcm.googleapis.com/v1/projects/citizen-safety-test/messages:send"
    assert payload["message"]["token"] == "fcm_guardian_token_123456"
    assert payload["message"]["android"]["priority"] == "HIGH"
    assert payload["message"]["data"]["incident_id"] == str(incident_id)


def test_fcm_provider_revokes_unregistered_token_and_records_failure_when_none_deliver():
    stale_id = str(uuid4())

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == "https://oauth2.googleapis.com/token":
            return httpx.Response(200, json={"access_token": "ya29.test-token", "expires_in": 3600})
        return httpx.Response(
            404,
            json={"error": {"status": "NOT_FOUND", "details": [{"errorCode": "UNREGISTERED"}]}},
        )

    rpc_calls: list[tuple[str, dict]] = []

    class FakeDB:
        def table(self, _name):
            q = MagicMock()
            for m in ("select", "eq", "in_", "order"):
                getattr(q, m).return_value = q
            q.execute.return_value = MagicMock(
                data=[{"id": str(uuid4()), "guardian_id": GUARDIAN_ID, "state": "queued", "attempt_count": 0}]
            )
            return q

        def rpc(self, name, args):
            rpc_calls.append((name, args))
            res = MagicMock()
            if name == "get_guardian_push_tokens":
                res.execute.return_value = MagicMock(
                    data=[{"device_id": stale_id, "fcm_token": "stale_fcm_token_12345678", "platform": "android"}]
                )
            else:
                res.execute.return_value = MagicMock(data=None)
            return res

    db = FakeDB()
    with httpx.Client(transport=httpx.MockTransport(handler)) as http_client:
        provider = FcmAlertProvider(
            db=db,
            owner_id=USER_ID,
            service_account_json=_test_service_account_json(),
            http_client=http_client,
        )
        deliver_queued_incident_alerts(db, str(uuid4()), USER_ID, provider)

    call_names = [name for name, _ in rpc_calls]
    assert "get_guardian_push_tokens" in call_names
    assert "revoke_stale_push_token" in call_names
    assert "record_incident_alert_failure" in call_names
    assert "record_incident_alert_result" not in call_names


def test_get_alert_provider_switches_between_mock_and_fcm(monkeypatch):
    monkeypatch.setattr(settings, "ALERT_PROVIDER", "mock")
    assert isinstance(get_alert_provider(), MockAlertProvider)

    monkeypatch.setattr(settings, "ALERT_PROVIDER", "fcm")
    monkeypatch.setattr(settings, "FCM_SERVICE_ACCOUNT_JSON", _test_service_account_json())
    monkeypatch.setattr(settings, "FCM_PROJECT_ID", "citizen-safety-test")
    provider = get_alert_provider(db=MagicMock(), owner_id=USER_ID)
    assert isinstance(provider, FcmAlertProvider)


def test_devices_migration_enforces_rls_and_revokes_public_rpc_grants():
    sql = (ROOT / "supabase/migrations/20261216000001_devices_and_fcm_push.sql").read_text(encoding="utf-8")
    assert "CREATE TABLE IF NOT EXISTS public.devices" in sql
    assert "ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY" in sql
    assert "auth.uid() = user_id" in sql
    assert "SECURITY DEFINER" in sql
    assert "public.register_device_token" in sql
    assert "public.revoke_device_token" in sql
    assert "public.get_guardian_push_tokens" in sql
    assert "public.revoke_stale_push_token" in sql
    assert "FROM PUBLIC, anon, service_role" in sql
