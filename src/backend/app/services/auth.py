import hmac
import logging
from datetime import UTC, datetime, timedelta

import jwt

from app.services.errors import InvalidCredentialsError

logger = logging.getLogger(__name__)

JWT_ALGORITHM = "HS256"
TOKEN_LIFETIME = timedelta(hours=24)


class AuthService:
    """Issues access tokens to callers who know the app password."""

    def __init__(self, app_password: str, jwt_secret: str) -> None:
        self._app_password = app_password
        self._jwt_secret = jwt_secret

    def issue_token(self, password: str) -> str:
        # The request id on these lines joins them to the access log's caller IP.
        if not hmac.compare_digest(password, self._app_password):
            logger.warning("login failed")
            raise InvalidCredentialsError("Invalid password")
        logger.info("login succeeded")
        payload = {"exp": datetime.now(UTC) + TOKEN_LIFETIME}
        return jwt.encode(payload, self._jwt_secret, algorithm=JWT_ALGORITHM)
