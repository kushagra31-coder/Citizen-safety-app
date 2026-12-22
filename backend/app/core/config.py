from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    PROJECT_NAME: str = "Citizen Safety"
    API_V1_STR: str = "/api/v1"
    
    # Supabase config
    SUPABASE_URL: str
    SUPABASE_KEY: str
    SUPABASE_JWT_SECRET: str | None = None
    SUPABASE_JWT_ISSUER: str
    SUPABASE_JWT_AUDIENCE: str
    SUPABASE_JWKS_URL: str | None = None
    
    # Database
    DATABASE_URL: str
    
    # Alert provider settings ("mock" for local/test, "fcm" for Firebase Cloud Messaging v1)
    ALERT_PROVIDER: Literal["mock", "fcm"] = "mock"
    FCM_PROJECT_ID: str | None = None
    FCM_SERVICE_ACCOUNT_JSON: str | None = None
    FCM_SERVICE_ACCOUNT_FILE: str | None = None

    # Tier-1 Server SMS provider ("mock" by default; keys reside ONLY in backend env)
    SMS_PROVIDER: Literal["mock", "fast2sms", "msg91", "twilio"] = "mock"
    FAST2SMS_API_KEY: str | None = None
    FAST2SMS_SENDER_ID: str | None = None
    FAST2SMS_TEMPLATE_ID: str | None = None
    MSG91_AUTH_KEY: str | None = None
    MSG91_TEMPLATE_ID: str | None = None
    MSG91_SENDER_ID: str | None = None
    TWILIO_ACCOUNT_SID: str | None = None
    TWILIO_AUTH_TOKEN: str | None = None
    TWILIO_FROM_NUMBER: str | None = None
    LOCATION_RETENTION_HOURS: int = 48
    APP_ENV: str = "development"
    CORS_ORIGINS: list[str] | None = None

    @property
    def allowed_cors_origins(self) -> list[str]:
        if self.CORS_ORIGINS is not None:
            return self.CORS_ORIGINS
        return [
            "http://localhost:3000",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:8081",
            "http://localhost:19006",
        ] if self.APP_ENV == "development" else []

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

settings = Settings()
