# ruff: noqa: B008
import logging

from fastapi import APIRouter, Depends, HTTPException

from app.core.security import get_current_user
from app.db.supabase import get_supabase_client
from app.schemas.me import ProfileResponse, ProfileUpdateRequest

router = APIRouter()
logger = logging.getLogger(__name__)


def _db(user: dict):
    return get_supabase_client(token=user.get("_token", ""))


def _format_profile(row: dict, current_user: dict) -> dict:
    return {
        "id": row["id"],
        "email": current_user.get("email"),
        "display_name": row["display_name"],
        "phone_number": row.get("phone_number"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _fallback_display_name(current_user: dict) -> str:
    meta = current_user.get("user_metadata") or {}
    if isinstance(meta, dict) and isinstance(meta.get("display_name"), str) and meta["display_name"].strip():
        return meta["display_name"].strip()
    email = current_user.get("email")
    if isinstance(email, str) and "@" in email:
        prefix = email.split("@", 1)[0].strip()
        if prefix:
            return prefix
    return "Citizen Safety User"


@router.get("/me", response_model=ProfileResponse)
def get_me(current_user: dict = Depends(get_current_user)):
    """Return the authenticated user's profile, auto-creating if absent."""
    user_id = current_user["sub"]
    db = _db(current_user)
    rows = db.table("profiles").select("*").eq("id", user_id).execute().data
    if rows:
        return _format_profile(rows[0], current_user)

    meta = current_user.get("user_metadata") or {}
    fallback_phone = meta.get("phone_number") if isinstance(meta, dict) else None
    try:
        res = db.rpc(
            "upsert_my_profile",
            {
                "p_user_id": user_id,
                "p_display_name": _fallback_display_name(current_user),
                "p_phone_number": fallback_phone,
            },
        ).execute()
    except Exception as exc:  # noqa: BLE001
        logger.error("profile_autocreate_failed user_id=%s error_type=%s", user_id, type(exc).__name__)
        raise HTTPException(status_code=500, detail="Profile could not be loaded.") from None

    created = res.data[0] if isinstance(res.data, list) and res.data else res.data
    if not created:
        raise HTTPException(status_code=404, detail="Profile not found.")
    return _format_profile(created, current_user)


@router.patch("/me", response_model=ProfileResponse)
def update_me(
    request: ProfileUpdateRequest,
    current_user: dict = Depends(get_current_user),
):
    """Update the authenticated user's display name and phone number."""
    user_id = current_user["sub"]
    db = _db(current_user)
    try:
        res = db.rpc(
            "upsert_my_profile",
            {
                "p_user_id": user_id,
                "p_display_name": request.display_name,
                "p_phone_number": request.phone_number,
            },
        ).execute()
    except Exception as exc:  # noqa: BLE001
        err = str(exc)
        if "INVALID_DISPLAY_NAME" in err:
            raise HTTPException(status_code=422, detail="Display name is invalid.") from None
        if "FORBIDDEN" in err:
            raise HTTPException(status_code=403, detail="Forbidden.") from None
        logger.error("profile_update_failed user_id=%s error_type=%s", user_id, type(exc).__name__)
        raise HTTPException(status_code=500, detail="Profile could not be updated.") from None

    row = res.data[0] if isinstance(res.data, list) and res.data else res.data
    if not row:
        raise HTTPException(status_code=500, detail="Profile update returned no record.")
    return _format_profile(row, current_user)
