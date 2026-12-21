from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.config import get_settings

_RETRY_AFTER_SECONDS = "60"


def client_ip(request: Request) -> str:
    """The caller's address. nginx sets X-Real-IP from the connection."""
    return request.headers.get("X-Real-IP") or get_remote_address(request)


# Routes decorate themselves with this at import, so it must exist before the
# app does. Redis shares counters across workers and restarts; an unset
# REDIS_URL (local dev, tests) means in-memory storage.
limiter = Limiter(key_func=client_ip, storage_uri=get_settings().redis_url)


async def _rate_limit_handler(_: Request, exc: Exception) -> JSONResponse:
    # Starlette types handlers as taking Exception; this one is only ever
    # registered for RateLimitExceeded, which carries .detail.
    detail = getattr(exc, "detail", "too many requests")
    return JSONResponse(
        {"detail": f"Rate limit exceeded: {detail}"},
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        headers={"Retry-After": _RETRY_AFTER_SECONDS},
    )


def register_rate_limiting(app: FastAPI) -> None:
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, _rate_limit_handler)
