from fastapi import APIRouter
from datetime import datetime

router = APIRouter()

@router.get("/health/live")
def health_live():
    return {
        "status": "ok",
        "service": "Citizen Safety Backend",
        "timestamp": datetime.utcnow().isoformat() + "Z"
    }
