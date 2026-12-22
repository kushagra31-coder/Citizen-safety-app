import json
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.services.alert_provider import (
    Fast2SmsProvider,
    MockAlertProvider,
    MockSmsProvider,
    Msg91SmsProvider,
    TwilioSmsProvider,
    deliver_queued_incident_alerts,
    dispatch_server_sms_for_incident,
    get_alert_capabilities,
    get_sms_provider,
)


class Query:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.filters = {}

    def select(self, *_): return self
    def eq(self, key, value): self.filters[key] = value; return self
    def is_(self, key, value): self.filters[key] = value; return self
    def in_(self, key, value): self.filters[key] = value; return self
    def order(self, key, **_): self.db.order_by = key; return self
    def execute(self):
        if self.db.table_resolver is not None:
            return type("Result", (), {"data": self.db.table_resolver(self.table, self.filters)})()
        return type("Result", (), {"data": self.db.rows})()


class DB:
    def __init__(self, rows, table_resolver=None):
        self.rows, self.calls = rows, []
        self.table_resolver = table_resolver

    def table(self, table): return Query(self, table)
    def rpc(self, name, args):
        self.calls.append((name, args))
        query = type("Rpc", (), {})()
        query.execute = lambda: None
        return query


def test_mock_provider_marks_queued_jobs_in_guardian_priority_order():
    incident_id, first, second = uuid4(), uuid4(), uuid4()
    db = DB([
        {"id": str(uuid4()), "guardian_id": str(first), "state": "queued", "attempt_count": 0},
        {"id": str(uuid4()), "guardian_id": str(second), "state": "queued", "attempt_count": 0},
    ])
    deliver_queued_incident_alerts(db, str(incident_id), str(uuid4()), MockAlertProvider())
    assert db.order_by == "stage"
    assert [name for name, _ in db.calls] == ["record_incident_alert_result"] * 2
    assert all(args["p_provider_ref"].startswith("mock:") for _, args in db.calls)


def test_one_provider_failure_does_not_stop_later_guardian_delivery():
    incident_id = uuid4()
    rows = [
        {"id": str(uuid4()), "guardian_id": str(uuid4()), "state": "queued", "attempt_count": 0},
        {"id": str(uuid4()), "guardian_id": str(uuid4()), "state": "queued", "attempt_count": 0},
    ]
    class FailFirst:
        def deliver(self, delivery_id, *_):
            if delivery_id == UUID(rows[0]["id"]):
                raise RuntimeError("network")
    db = DB(rows)
    deliver_queued_incident_alerts(db, str(incident_id), str(uuid4()), FailFirst())
    assert [name for name, _ in db.calls] == ["record_incident_alert_failure", "record_incident_alert_result"]


def test_get_sms_provider_defaults_to_mock(monkeypatch):
    monkeypatch.setattr(settings, "SMS_PROVIDER", "mock")
    provider = get_sms_provider()
    assert isinstance(provider, MockSmsProvider)
    assert provider.is_mock is True
    ref = provider.send_sms("+919876543210", "SOS", uuid4(), uuid4())
    assert ref.startswith("mock_sms:")


def test_fast2sms_provider_posts_dlt_payload_and_handles_errors():
    seen = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append((str(req.url), req.headers.get("authorization"), json.loads(req.content.decode())))
        return httpx.Response(200, json={"return": True, "request_id": "f2s-123"})

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        p = Fast2SmsProvider(api_key="test-key", sender_id="SHLDIN", template_id="170717", http_client=client)
        ref = p.send_sms("+91 98765-43210", "SOS", uuid4(), uuid4(), {"sender": "Asha", "map_url": "https://maps.google.com/?q=22.7,75.8"})

    assert ref == "fast2sms:f2s-123"
    assert seen[0][0] == "https://www.fast2sms.com/dev/bulkV2"
    assert seen[0][1] == "test-key"
    assert seen[0][2]["route"] == "dlt"
    assert seen[0][2]["numbers"] == "9876543210"

    def fail_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"return": False})

    with httpx.Client(transport=httpx.MockTransport(fail_handler)) as client:
        p = Fast2SmsProvider(api_key="bad", http_client=client)
        with pytest.raises(RuntimeError, match="FAST2SMS_HTTP_401"):
            p.send_sms("9876543210", "SOS", uuid4(), uuid4())


def test_msg91_and_twilio_providers_post_expected_payloads():
    msg91_seen = []

    def msg91_handler(req: httpx.Request) -> httpx.Response:
        msg91_seen.append((req.headers.get("authkey"), json.loads(req.content.decode())))
        return httpx.Response(200, json={"type": "success", "request_id": "m91-abc"})

    with httpx.Client(transport=httpx.MockTransport(msg91_handler)) as client:
        p = Msg91SmsProvider(auth_key="m-key", template_id="tmpl-1", sender_id="SHLD", http_client=client)
        ref = p.send_sms("9876543210", "SOS", uuid4(), uuid4(), {"sender": "Asha", "map_url": "https://maps.google.com/?q=1,2"})
    assert ref == "msg91:m91-abc"
    assert msg91_seen[0][0] == "m-key"
    assert msg91_seen[0][1]["recipients"][0]["mobiles"] == "919876543210"

    twilio_seen = []

    def twilio_handler(req: httpx.Request) -> httpx.Response:
        twilio_seen.append((str(req.url), req.content.decode()))
        return httpx.Response(201, json={"sid": "SM123"})

    with httpx.Client(transport=httpx.MockTransport(twilio_handler)) as client:
        tw = TwilioSmsProvider(account_sid="AC123", auth_token="tok", from_number="+15550001", http_client=client)
        ref = tw.send_sms("+919876543210", "SOS alert", uuid4(), uuid4())
    assert ref == "twilio:SM123"
    assert "AC123/Messages.json" in twilio_seen[0][0]


def test_dispatch_server_sms_uses_guardian_phones_and_isolates_failures():
    owner_id, g1, g2, inc_id = str(uuid4()), str(uuid4()), str(uuid4()), str(uuid4())

    def resolver(table, filters):
        if table == "guardian_links":
            return [{"guardian_id": g1, "priority": 1}, {"guardian_id": g2, "priority": 2}]
        if table == "profiles":
            uid = filters.get("id")
            if uid == owner_id:
                return [{"display_name": "Riya"}]
            if uid == g1:
                return [{"phone_number": "9876543210"}]
            if uid == g2:
                return [{"phone_number": "9123456789"}]
        return []

    class PartialFailSms:
        provider_name = "mock"
        is_mock = True
        calls = []

        def send_sms(self, phone, message, incident_id, guardian_id, template_vars=None):
            self.calls.append((phone, message))
            if phone.endswith("6789"):
                raise RuntimeError("carrier_error")
            return f"ok:{incident_id}"

    sms = PartialFailSms()
    summary = dispatch_server_sms_for_incident(
        DB([], resolver),
        {"id": inc_id},
        owner_id,
        location=SimpleNamespace(latitude=22.7196, longitude=75.8577),
        sms_provider=sms,
    )
    assert summary["sent"] == 1
    assert summary["failed"] == 1
    assert len(sms.calls) == 2
    assert "maps.google.com/?q=22.7196,75.8577" in sms.calls[0][1]


def test_health_capabilities_endpoint_exposes_no_secrets(monkeypatch):
    monkeypatch.setattr(settings, "ALERT_PROVIDER", "fcm")
    monkeypatch.setattr(settings, "FCM_SERVICE_ACCOUNT_JSON", '{"client_email":"x","private_key":"secret-key"}')
    monkeypatch.setattr(settings, "SMS_PROVIDER", "fast2sms")
    monkeypatch.setattr(settings, "FAST2SMS_API_KEY", "super-secret-fast2sms-key")

    caps = get_alert_capabilities()
    assert caps == {
        "push_provider": "fcm",
        "push_configured": True,
        "sms_provider": "fast2sms",
        "sms_configured": True,
    }

    resp = TestClient(app).get("/api/v1/health/capabilities")
    assert resp.status_code == 200
    raw = resp.text
    assert "super-secret-fast2sms-key" not in raw
    assert "secret-key" not in raw
    assert resp.json()["sms_configured"] is True
