from fastapi import APIRouter

from app.models.health import HealthResponse

# Public by design: container health checks call it without credentials.
router = APIRouter()


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse()
