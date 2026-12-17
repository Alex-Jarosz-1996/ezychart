from fastapi import APIRouter, Request

from app.middleware.rate_limit import limiter
from app.models.auth import LoginRequest, TokenResponse
from app.routes.dependencies import ServicesDep

# Public by design: logging in is how a caller gets a token.
router = APIRouter(prefix="/api/auth")


@router.post("/login", response_model=TokenResponse)
@limiter.limit("5/minute")
def login(request: Request, body: LoginRequest, services: ServicesDep) -> TokenResponse:
    return TokenResponse(access_token=services.auth.issue_token(body.password))
