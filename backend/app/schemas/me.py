from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


class ProfileUpdateRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=120)
    phone_number: str | None = Field(default=None, max_length=40)

    @field_validator("display_name")
    @classmethod
    def strip_display_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("display_name cannot be blank")
        return cleaned

    @field_validator("phone_number")
    @classmethod
    def normalize_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ProfileResponse(BaseModel):
    id: UUID
    email: str | None = None
    display_name: str
    phone_number: str | None = None
    created_at: datetime
    updated_at: datetime
