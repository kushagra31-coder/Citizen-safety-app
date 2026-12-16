from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class DeviceRegisterRequest(BaseModel):
    fcm_token: str = Field(..., min_length=16, max_length=4096)
    platform: Literal["android", "ios", "web"] = "android"
    device_name: str | None = Field(default=None, max_length=120)

    @field_validator("fcm_token")
    @classmethod
    def validate_token_not_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 16:
            raise ValueError("fcm_token must be at least 16 non-whitespace characters")
        return cleaned

    @field_validator("device_name")
    @classmethod
    def normalize_device_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class DeviceResponse(BaseModel):
    id: UUID
    user_id: UUID
    platform: Literal["android", "ios", "web"]
    device_name: str | None = None
    token_preview: str
    last_seen_at: datetime
    revoked_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class DeviceListResponse(BaseModel):
    items: list[DeviceResponse]
