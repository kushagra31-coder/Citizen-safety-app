"""Tests for /api/v1/me profile endpoints and auth.users -> public.profiles sync migration."""
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app

ROOT = Path(__file__).resolve().parents[2]
USER_ID = str(uuid4())
NOW = datetime.now(UTC).isoformat()


def _mock_user(user_id: str = USER_ID):
    def _dep():
        return {
            "sub": user_id,
            "email": "citizen@example.org",
            "user_metadata": {"display_name": "Asha", "phone_number": "+919876543210"},
            "role": "authenticated",
            "_token": "tok",
        }
    return _dep


def _profile_row(**overrides):
    row = {
        "id": USER_ID,
        "display_name": "Asha",
        "phone_number": "+919876543210",
        "created_at": NOW,
        "updated_at": NOW,
    }
    row.update(overrides)
    return row


def _make_db(*, table_rows=None, rpc_data=None):
    db = MagicMock()
    query = MagicMock()
    for method in ("select", "eq"):
        getattr(query, method).return_value = query
    query.execute.return_value = MagicMock(data=table_rows if table_rows is not None else [])
    db.table.return_value = query

    rpc = MagicMock()
    rpc.execute.return_value = MagicMock(data=rpc_data)
    db.rpc.return_value = rpc
    return db


client = TestClient(app)


def test_me_endpoints_require_authentication():
    saved = app.dependency_overrides.pop(get_current_user, None)
    try:
        assert client.get("/api/v1/me").status_code in (401, 403)
        assert client.patch("/api/v1/me", json={"display_name": "Asha"}).status_code in (401, 403)
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved


def test_get_me_returns_existing_profile():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user()
    db = _make_db(table_rows=[_profile_row()])
    try:
        with patch("app.api.v1.me.get_supabase_client", return_value=db):
            resp = client.get("/api/v1/me")
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert resp.status_code == 200
    body = resp.json()
    assert body["id"] == USER_ID
    assert body["email"] == "citizen@example.org"
    assert body["display_name"] == "Asha"
    db.rpc.assert_not_called()


def test_get_me_auto_creates_missing_profile_from_jwt_metadata():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user()
    db = _make_db(table_rows=[], rpc_data=[_profile_row()])
    try:
        with patch("app.api.v1.me.get_supabase_client", return_value=db):
            resp = client.get("/api/v1/me")
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert resp.status_code == 200
    db.rpc.assert_called_once_with(
        "upsert_my_profile",
        {
            "p_user_id": USER_ID,
            "p_display_name": "Asha",
            "p_phone_number": "+919876543210",
        },
    )


def test_patch_me_updates_profile_and_rejects_blank_name():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user()
    db = _make_db(rpc_data=[_profile_row(display_name="Asha Verma", phone_number="+919999999999")])
    try:
        with patch("app.api.v1.me.get_supabase_client", return_value=db):
            bad_resp = client.patch("/api/v1/me", json={"display_name": "   "})
            ok_resp = client.patch(
                "/api/v1/me",
                json={"display_name": "Asha Verma", "phone_number": "+919999999999"},
            )
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert bad_resp.status_code == 422
    assert ok_resp.status_code == 200
    assert ok_resp.json()["display_name"] == "Asha Verma"


def test_profile_signup_migration_has_trigger_and_strict_grants():
    sql = (ROOT / "supabase/migrations/20261216000002_profile_signup_sync.sql").read_text(encoding="utf-8")
    assert "CREATE OR REPLACE FUNCTION public.handle_new_user()" in sql
    assert "AFTER INSERT ON auth.users" in sql
    assert "public.upsert_my_profile" in sql
    assert "FROM PUBLIC, anon, service_role" in sql
