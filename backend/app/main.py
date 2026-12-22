from collections import defaultdict, deque
import logging
import re
import threading
import time
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.middleware.base import BaseHTTPMiddleware

from app.api.v1.devices import router as devices_router
from app.api.v1.guardians import router as guardians_router
from app.api.v1.incidents import router as incidents_router
from app.api.v1.journeys import router as journeys_router
from app.api.v1.locations import router as locations_router
from app.api.v1.me import router as me_router
from app.api.v1.safety_zones import router as safety_zones_router
from app.core.config import settings
from app.db.supabase import get_supabase_client
from app.services.alert_provider import get_alert_capabilities

logger = logging.getLogger("sheild.api")

app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Emergency alert and guardian coordination MVP",
    version="1.0.0",
    docs_url="/docs" if settings.APP_ENV == "development" else None,
    redoc_url="/redoc" if settings.APP_ENV == "development" else None,
    openapi_url="/openapi.json" if settings.APP_ENV == "development" else None,
)


class SecurityAndRateLimitMiddleware(BaseHTTPMiddleware):
    """Attach anti-OSINT security headers and rate-limit enumeration-sensitive endpoints."""

    _rate_lock = threading.Lock()
    _hits: dict[str, deque[float]] = defaultdict(deque)
    _SENSITIVE_PREFIXES = ("/api/v1/guardians/invites", "/api/v1/guardians/accept")

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if settings.APP_ENV != "test" and any(path.startswith(prefix) for prefix in self._SENSITIVE_PREFIXES):
            client_ip = request.client.host if request.client else "unknown"
            key = f"{client_ip}:{path}"
            now = time.monotonic()
            with self._rate_lock:
                bucket = self._hits[key]
                while bucket and now - bucket[0] > 60.0:
                    bucket.popleft()
                if len(bucket) >= 30:
                    return JSONResponse(
                        status_code=429,
                        headers={"Retry-After": "60", "X-Content-Type-Options": "nosniff"},
                        content={
                            "detail": "Too many requests. Please wait before retrying.",
                            "error": {"code": "RATE_LIMITED", "message": "Too many requests. Please wait before retrying."},
                        },
                    )
                bucket.append(now)

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = "geolocation=(self), microphone=(self)"
        if path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response


app.add_middleware(SecurityAndRateLimitMiddleware)

class RequestIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        request_id = request.headers.get("X-Request-ID") or str(uuid4())
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,128}", request_id):
            request_id = str(uuid4())
        request.state.request_id = request_id
        started = time.monotonic()
        try:
            response = await call_next(request)
            response.headers["X-Request-ID"] = request_id
            logger.info("request_complete request_id=%s method=%s path=%s status=%s duration_ms=%d", request_id, request.method, request.url.path, response.status_code, round((time.monotonic() - started) * 1000))
            return response
        except Exception as exc:
            logger.error("request_failed request_id=%s method=%s path=%s error_type=%s", request_id, request.method, request.url.path, type(exc).__name__)
            raise

app.add_middleware(RequestIdMiddleware)


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    messages = {401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 422: "VALIDATION_ERROR", 429: "RATE_LIMITED"}
    message = str(exc.detail) if exc.status_code < 500 else "The request could not be completed."
    body = {"code": messages.get(exc.status_code, "REQUEST_ERROR"), "message": message, "request_id": getattr(request.state, "request_id", None)}
    return JSONResponse(status_code=exc.status_code, headers=exc.headers, content={"detail": message, "error": body})


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    message = "Request validation failed."
    body = {"code": "VALIDATION_ERROR", "message": message, "request_id": getattr(request.state, "request_id", None)}
    return JSONResponse(status_code=422, content={"detail": message, "error": body})

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

class HealthResponse(BaseModel):
    status: str
    message: str


class AlertCapabilitiesResponse(BaseModel):
    status: str
    push_provider: str
    push_configured: bool
    sms_provider: str
    sms_configured: bool

@app.get(f"{settings.API_V1_STR}/health/live", response_model=HealthResponse, tags=["Health"])
def health_live():
    """
    Process health, no secrets.
    """
    return {"status": "ok", "message": "Citizen Safety backend is alive"}


@app.head(f"{settings.API_V1_STR}/health/live", tags=["Health"], operation_id="headHealthLive")
def health_live_head():
    """HEAD liveness probe for external monitors such as UptimeRobot."""
    return Response(status_code=200)


@app.get(f"{settings.API_V1_STR}/health/ready", response_model=HealthResponse, tags=["Health"])
def health_ready():
    """Readiness requires Supabase/PostgREST to answer; liveness does not."""
    try:
        get_supabase_client().table("profiles").select("id").limit(1).execute()
    except Exception as exc:  # noqa: BLE001 - readiness covers driver/network failures.
        logger.error("readiness_check_failed error_type=%s", type(exc).__name__)
        from fastapi import HTTPException
        raise HTTPException(status_code=503, detail="Required database service is unavailable.") from None
    return {"status": "ok", "message": "Required dependencies are available"}


@app.head(f"{settings.API_V1_STR}/health/ready", tags=["Health"], operation_id="headHealthReady")
def health_ready_head():
    """HEAD readiness probe for external monitors such as UptimeRobot."""
    health_ready()
    return Response(status_code=200)


@app.get(f"{settings.API_V1_STR}/health/capabilities", response_model=AlertCapabilitiesResponse, tags=["Health"])
def health_capabilities():
    """Returns non-secret alert tier capabilities (push & server SMS provider status)."""
    caps = get_alert_capabilities()
    return {"status": "ok", **caps}

app.include_router(incidents_router, prefix=f"{settings.API_V1_STR}/incidents", tags=["Incidents"])
app.include_router(guardians_router, prefix=f"{settings.API_V1_STR}/guardians", tags=["Guardians"])
app.include_router(journeys_router, prefix=f"{settings.API_V1_STR}/journeys", tags=["Safe Journey"])
app.include_router(locations_router, prefix=f"{settings.API_V1_STR}/locations", tags=["Live Locations"])
app.include_router(devices_router, prefix=f"{settings.API_V1_STR}/devices", tags=["Devices"])
app.include_router(me_router, prefix=settings.API_V1_STR, tags=["Profile"])
app.include_router(safety_zones_router, prefix=f"{settings.API_V1_STR}/safety-zones", tags=["Safety Zones"])
