from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

ZoneKind = Literal["hazard", "crowd_zone"]
ReportType = Literal[
    "DARK_STREET",
    "HARASSMENT",
    "POLICE_BOOTH",
    "SAFE_HAVEN",
    "SUSPICIOUS_ACTIVITY",
    "CROWD_ZONE",
]
SeverityLevel = Literal["LOW", "MEDIUM", "HIGH", "SAFE"]
DensityLevel = Literal["HIGH", "MODERATE", "LOW_DESERTED"]


class SafetyZoneCreateRequest(BaseModel):
    zone_kind: ZoneKind = "hazard"
    report_type: ReportType
    title: str = Field(..., min_length=1, max_length=160)
    description: str = Field(default="", max_length=500)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    radius_meters: int = Field(default=150, ge=10, le=10000)
    severity: SeverityLevel
    safety_score: float | None = Field(default=None, ge=0.0, le=10.0)
    density_level: DensityLevel | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("title cannot be blank")
        return cleaned

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str) -> str:
        return value.strip()


class SafetyZoneResponse(BaseModel):
    id: UUID
    reporter_id: UUID | None = None
    zone_kind: ZoneKind
    report_type: ReportType
    title: str
    description: str = ""
    latitude: float
    longitude: float
    radius_meters: int
    severity: SeverityLevel
    safety_score: float | None = None
    density_level: DensityLevel | None = None
    verified_count: int
    distance_meters: float | None = None
    expires_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class SafetyZoneListResponse(BaseModel):
    items: list[SafetyZoneResponse]
