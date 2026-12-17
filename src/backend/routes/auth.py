import hmac
import logging
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, HTTPException, Request

from core.dependencies import JWT_ALGORITHM
from core.limiter import limiter
from core.settings import settings
from models.auth import LoginRequest, TokenResponse

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth")

_TOKEN_LIFETIME = timedelta(hours=24)


@router.post("/login", response_model=TokenResponse)
@limiter.limit("5/minute")
def login(request: Request, body: LoginRequest):
    client_host = request.client.host if request.client else "unknown"
    if not hmac.compare_digest(body.password, settings.app_password):
        logger.warning("Failed login attempt from %s", client_host)
        raise HTTPException(status_code=401, detail="Invalid password")

    payload = {"exp": datetime.now(timezone.utc) + _TOKEN_LIFETIME}
    token = jwt.encode(payload, settings.jwt_secret, algorithm=JWT_ALGORITHM)
    logger.info("Successful login from %s", client_host)
    return TokenResponse(access_token=token)
