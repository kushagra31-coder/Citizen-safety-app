# ruff: noqa: B008
import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.core.security import get_current_user
from app.db.supabase import get_supabase_client
from app.schemas.safety_zone import (
    SafetyZoneCreateRequest,
    SafetyZoneListResponse,
    SafetyZoneResponse,
)

router = APIRouter()
logger = logging.getLogger(__name__)


def _db(user: dict):
    return get_supabase_client(token=user.get("_token", ""))


def _format_zone(row: dict) -> dict:
    return {
        "id": row["id"],
        "reporter_id": row.get("reporter_id"),
        "zone_kind": row["zone_kind"],
        "report_type": row["report_type"],
        "title": row["title"],
        "description": row.get("description") or "",
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "radius_meters": row["radius_meters"],
        "severity": row["severity"],
        "safety_score": row.get("safety_score"),
        "density_level": row.get("density_level"),
        "verified_count": row.get("verified_count", 1),
        "distance_meters": row.get("distance_meters"),
        "expires_at": row.get("expires_at"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("", response_model=SafetyZoneListResponse)
def list_safety_zones(
    lat: float | None = Query(default=None, ge=-90.0, le=90.0),
    lon: float | None = Query(default=None, ge=-180.0, le=180.0),
    radius_m: float = Query(default=5000.0, ge=50.0, le=50000.0),
    current_user: dict = Depends(get_current_user),
):
    """List active safety zones, or nearby zones sorted by distance when lat & lon are supplied."""
    if (lat is None) != (lon is None):
        raise HTTPException(status_code=422, detail="Both lat and lon must be provided together.")

    db = _db(current_user)
    if lat is not None and lon is not None:
        rows = db.rpc(
            "get_nearby_safety_zones",
            {"p_lat": lat, "p_lon": lon, "p_radius_m": radius_m},
        ).execute().data
    else:
        rows = (
            db.table("safety_zones")
            .select(
                "id,reporter_id,zone_kind,report_type,title,description,latitude,longitude,"
                "radius_meters,severity,safety_score,density_level,verified_count,expires_at,created_at,updated_at"
            )
            .order("created_at", desc=True)
            .limit(200)
            .execute()
            .data
        )

    return {"items": [_format_zone(r) for r in (rows or [])]}


@router.post("", response_model=SafetyZoneResponse, status_code=status.HTTP_201_CREATED)
def create_safety_zone(
    request: SafetyZoneCreateRequest,
    current_user: dict = Depends(get_current_user),
):
    """Create a community hazard, safe haven, or crowd zone report."""
    user_id = current_user["sub"]
    db = _db(current_user)
    try:
        res = db.table("safety_zones").insert({
            "reporter_id": user_id,
            "zone_kind": request.zone_kind,
            "report_type": request.report_type,
            "title": request.title,
            "description": request.description,
            "latitude": request.latitude,
            "longitude": request.longitude,
            "radius_meters": request.radius_meters,
            "severity": request.severity,
            "safety_score": request.safety_score,
            "density_level": request.density_level,
        }).execute()
    except Exception as exc:  # noqa: BLE001
        logger.error("safety_zone_create_failed user_id=%s error_type=%s", user_id, type(exc).__name__)
        raise HTTPException(status_code=500, detail="Safety zone could not be created.") from None

    rows = res.data or []
    if not rows:
        raise HTTPException(status_code=500, detail="Safety zone creation returned no record.")
    return _format_zone(rows[0])


@router.post("/{zone_id}/verify", response_model=SafetyZoneResponse)
def verify_safety_zone(
    zone_id: UUID,
    current_user: dict = Depends(get_current_user),
):
    """Idempotently verify an active safety zone (at most once per user)."""
    user_id = current_user["sub"]
    db = _db(current_user)
    try:
        res = db.rpc(
            "verify_safety_zone",
            {"p_zone_id": str(zone_id), "p_user_id": user_id},
        ).execute()
    except Exception as exc:  # noqa: BLE001
        logger.error("safety_zone_verify_failed user_id=%s zone_id=%s error_type=%s", user_id, zone_id, type(exc).__name__)
        raise HTTPException(status_code=500, detail="Safety zone could not be verified.") from None

    rows = res.data if isinstance(res.data, list) else ([res.data] if res.data else [])
    if not rows:
        raise HTTPException(status_code=404, detail="Safety zone not found.")
    return _format_zone(rows[0])


@router.delete("/{zone_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_safety_zone(
    zone_id: UUID,
    current_user: dict = Depends(get_current_user),
):
    """Delete a safety zone created by the authenticated caller."""
    user_id = current_user["sub"]
    db = _db(current_user)
    res = (
        db.table("safety_zones")
        .delete()
        .eq("id", str(zone_id))
        .eq("reporter_id", user_id)
        .execute()
    )
    if not (res.data or []):
        raise HTTPException(status_code=404, detail="Safety zone not found or unauthorized.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
