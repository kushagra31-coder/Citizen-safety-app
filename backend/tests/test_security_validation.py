from fastapi.testclient import TestClient
import pytest

from app.core.security import get_current_user
from app.core.validation import validate_email, validate_phone_number, validate_safe_text
from app.main import app

client = TestClient(app)


def test_email_and_phone_validation_rejects_invalid_and_sqli_inputs():
    assert validate_email("User.Name+safety@Example.com") == "user.name+safety@example.com"
    for bad_email in ["notanemail", "a@b", "user..dot@example.com", "a' OR '1'='1@evil.com"]:
        with pytest.raises(ValueError):
            validate_email(bad_email)

    assert validate_phone_number("9876543210") == "+919876543210"
    assert validate_phone_number("+1 555 0100") == "+15550100"
    for bad_phone in ["123", "abcdef1234", "0000000000", "+919876543210; DROP TABLE users;--"]:
        with pytest.raises(ValueError):
            validate_phone_number(bad_phone)


def test_safe_text_blocks_sqli_and_xss():
    assert validate_safe_text("  Connaught   Place  ", "destination") == "Connaught Place"
    for payload in [
        "Alice'; DROP TABLE profiles;--",
        "<script>alert(1)</script>",
        "test UNION SELECT * FROM auth.users",
        "bad' OR '1'='1",
    ]:
        with pytest.raises(ValueError):
            validate_safe_text(payload, "field")


def test_security_headers_present_on_api_responses():
    app.dependency_overrides.clear()
    res = client.get("/api/v1/health/live")
    assert res.status_code == 200
    assert res.headers.get("X-Content-Type-Options") == "nosniff"
    assert res.headers.get("X-Frame-Options") == "DENY"
    assert res.headers.get("Referrer-Policy") == "no-referrer"
    assert res.headers.get("Cache-Control") == "no-store"

    head_res = client.head("/api/v1/health/live")
    assert head_res.status_code == 200


def test_api_rejects_sqli_and_invalid_phone_in_guardian_invite():
    app.dependency_overrides[get_current_user] = lambda: {"sub": "user-1", "_token": "tok"}
    try:
        res_bad_phone = client.post(
            "/api/v1/guardians/invites",
            json={"display_name": "Mom", "phone_number": "123", "priority": 1},
        )
        assert res_bad_phone.status_code == 422

        res_sqli = client.post(
            "/api/v1/guardians/invites",
            json={"display_name": "Mom'; DROP TABLE profiles;--", "phone_number": "+919876543210", "priority": 1},
        )
        assert res_sqli.status_code == 422
    finally:
        app.dependency_overrides.clear()
