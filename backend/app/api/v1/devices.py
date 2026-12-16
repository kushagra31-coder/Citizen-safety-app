# ruff: noqa: B008
import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.security import get_current_user
from app.db.supabase import get_supabase_client
from app.schemas.device import (
    DeviceListResponse,
    DeviceRegisterRequest,
    DeviceResponse,
)

router = APIRouter()
logger = logging.getLogger(__name__)


def _mask_token(token: str | None) -> str:
    if not token:
        return "••••"
    trimmed = token.strip()
    if len(trimmed) <= 6:
        return "••••"
    return f"••••{trimmed[-6:]}"


def _format_device(row: dict) -> dict:
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "platform": row["platform"],
        "device_name": row.get("device_name"),
        "token_preview": _mask_token(row.get("fcm_token")),
        "last_seen_at": row["last_seen_at"],
        "revoked_at": row.get("revoked_at"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _db(user: dict):
    return get_supabase_client(token=user.get("_token", ""))


@router.post("", response_model=DeviceResponse, status_code=status.HTTP_201_CREATED)
def register_device(
    request: DeviceRegisterRequest,
    current_user: dict = Depends(get_current_user),
):
    """Register or refresh an FCM push token for the authenticated user."""
    user_id = current_user["sub"]
    db = _db(current_user)
    try:
        result = db.rpc(
            "register_device_token",
            {
                "p_user_id": user_id,
                "p_fcm_token": request.fcm_token,
                "p_platform": request.platform,
                "p_device_name": request.device_name,
            },
        ).execute()
    except Exception as exc:  # noqa: BLE001 - PostgREST errors vary by client version.
        error = str(exc)
        if "INVALID_FCM_TOKEN" in error or "INVALID_PLATFORM" in error:
            raise HTTPException(status_code=422, detail="Device registration details are invalid.") from None
        if "FORBIDDEN" in error:
            raise HTTPException(status_code=403, detail="Forbidden.") from None
        logger.error("device_register_failed user_id=%s error_type=%s", user_id, type(exc).__name__)
        raise HTTPException(status_code=500, detail="Device could not be registered.") from None

    rows = result.data if isinstance(result.data, list) else ([result.data] if result.data else [])
    if not rows:
        raise HTTPException(status_code=500, detail="Device registration returned no record.")
    return _format_device(rows[0])


@router.get("", response_model=DeviceListResponse)
def list_devices(current_user: dict = Depends(get_current_user)):
    """List active registered push devices belonging to the authenticated user."""
    user_id = current_user["sub"]
    db = _db(current_user)
    rows = (
        db.table("devices")
        .select("id,user_id,platform,device_name,fcm_token,last_seen_at,revoked_at,created_at,updated_at")
        .eq("user_id", user_id)
        .is_("revoked_at", "null")
        .order("last_seen_at", desc=True)
        .execute()
        .data
    )
    return {"items": [_format_device(row) for row in (rows or [])]}


@router.delete("/{device_id}", response_model=DeviceResponse)
def revoke_device(
    device_id: UUID,
    current_user: dict = Depends(get_current_user),
):
    """Revoke a registered device token owned by the authenticated user."""
    user_id = current_user["sub"]
    db = _db(current_user)
    try:
        result = db.rpc(
            "revoke_device_token",
            {
                "p_user_id": user_id,
                "p_device_id": str(device_id),
            },
        ).execute()
    except Exception as exc:  # noqa: BLE001
        logger.error("device_revoke_failed user_id=%s device_id=%s error_type=%s", user_id, device_id, type(exc).__name__)
        raise HTTPException(status_code=500, detail="Device could not be revoked.") from None

    rows = result.data if isinstance(result.data, list) else ([result.data] if result.data else [])
    if not rows:
        raise HTTPException(status_code=404, detail="Device not found or unauthorized.")
    return _format_device(rows[0])
