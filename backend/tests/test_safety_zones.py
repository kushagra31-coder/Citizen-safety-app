"""Tests for PostGIS safety_zones migration and /api/v1/safety-zones endpoints."""
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

from fastapi.testclient import TestClient

from app.core.security import get_current_user
from app.main import app

ROOT = Path(__file__).resolve().parents[2]
USER_ID = str(uuid4())
ZONE_ID = str(uuid4())
NOW = datetime.now(UTC).isoformat()


def _mock_user(user_id: str = USER_ID):
    def _dep():
        return {"sub": user_id, "role": "authenticated", "_token": "tok"}
    return _dep


def _zone_row(**overrides):
    row = {
        "id": ZONE_ID,
        "reporter_id": USER_ID,
        "zone_kind": "hazard",
        "report_type": "DARK_STREET",
        "title": "Unlit alley near metro exit",
        "description": "Streetlights out",
        "latitude": 28.6139,
        "longitude": 77.2090,
        "radius_meters": 150,
        "severity": "HIGH",
        "safety_score": None,
        "density_level": None,
        "verified_count": 1,
        "distance_meters": 42.5,
        "expires_at": None,
        "created_at": NOW,
        "updated_at": NOW,
    }
    row.update(overrides)
    return row


def _make_db(*, table_rows=None, rpc_data=None):
    db = MagicMock()
    query = MagicMock()
    for method in ("select", "insert", "delete", "eq", "order", "limit"):
        getattr(query, method).return_value = query
    query.execute.return_value = MagicMock(data=table_rows if table_rows is not None else [])
    db.table.return_value = query

    rpc = MagicMock()
    rpc.execute.return_value = MagicMock(data=rpc_data)
    db.rpc.return_value = rpc
    return db


client = TestClient(app)


def test_safety_zones_require_authentication():
    saved = app.dependency_overrides.pop(get_current_user, None)
    try:
        assert client.get("/api/v1/safety-zones").status_code in (401, 403)
        assert client.post(
            "/api/v1/safety-zones",
            json={
                "report_type": "DARK_STREET",
                "title": "Test",
                "latitude": 28.61,
                "longitude": 77.20,
                "severity": "HIGH",
            },
        ).status_code in (401, 403)
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved


def test_list_nearby_safety_zones_uses_postgis_rpc_and_validates_coord_pair():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user()
    db = _make_db(rpc_data=[_zone_row()])
    try:
        with patch("app.api.v1.safety_zones.get_supabase_client", return_value=db):
            partial = client.get("/api/v1/safety-zones?lat=28.61")
            nearby = client.get("/api/v1/safety-zones?lat=28.6139&lon=77.2090&radius_m=2500")
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert partial.status_code == 422
    assert nearby.status_code == 200
    items = nearby.json()["items"]
    assert len(items) == 1
    assert items[0]["distance_meters"] == 42.5
    db.rpc.assert_called_once_with(
        "get_nearby_safety_zones",
        {"p_lat": 28.6139, "p_lon": 77.2090, "p_radius_m": 2500.0},
    )


def test_create_verify_and_delete_safety_zone():
    saved = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _mock_user()
    db_create = _make_db(table_rows=[_zone_row()])
    db_verify = _make_db(rpc_data=[_zone_row(verified_count=2)])
    db_delete = _make_db(table_rows=[_zone_row()])
    db_missing = _make_db(table_rows=[])
    try:
        with patch("app.api.v1.safety_zones.get_supabase_client", return_value=db_create):
            create_resp = client.post(
                "/api/v1/safety-zones",
                json={
                    "report_type": "DARK_STREET",
                    "title": "Unlit alley near metro exit",
                    "description": "Streetlights out",
                    "latitude": 28.6139,
                    "longitude": 77.2090,
                    "severity": "HIGH",
                },
            )
        with patch("app.api.v1.safety_zones.get_supabase_client", return_value=db_verify):
            verify_resp = client.post(f"/api/v1/safety-zones/{ZONE_ID}/verify")
        with patch("app.api.v1.safety_zones.get_supabase_client", return_value=db_delete):
            del_resp = client.delete(f"/api/v1/safety-zones/{ZONE_ID}")
        with patch("app.api.v1.safety_zones.get_supabase_client", return_value=db_missing):
            missing_del = client.delete(f"/api/v1/safety-zones/{ZONE_ID}")
    finally:
        if saved is not None:
            app.dependency_overrides[get_current_user] = saved
        else:
            app.dependency_overrides.pop(get_current_user, None)

    assert create_resp.status_code == 201
    assert create_resp.json()["id"] == ZONE_ID
    assert verify_resp.status_code == 200
    assert verify_resp.json()["verified_count"] == 2
    assert del_resp.status_code == 204
    assert missing_del.status_code == 404


def test_safety_zones_migration_has_postgis_gist_rls_and_grants():
    sql = (ROOT / "supabase/migrations/20261216000003_safety_zones_postgis.sql").read_text(encoding="utf-8")
    assert "CREATE EXTENSION IF NOT EXISTS postgis" in sql
    assert "GEOGRAPHY(Point, 4326)" in sql
    assert "USING GIST (location)" in sql
    assert "ST_DWithin" in sql
    assert "ALTER TABLE public.safety_zones ENABLE ROW LEVEL SECURITY" in sql
    assert "ALTER TABLE public.safety_zone_verifications ENABLE ROW LEVEL SECURITY" in sql
    assert "FROM PUBLIC, anon, service_role" in sql
