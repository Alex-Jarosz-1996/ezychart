import hmac
import logging
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.services.errors import (
    InvalidCredentialsError,
    InvalidSessionError,
    LoginLockedError,
    SessionExpiredError,
    UpstreamUnavailableError,
)

logger = logging.getLogger(__name__)

# The session contract the gateway and backtest service verify as well.
JWT_ALGORITHM = "HS256"
TOKEN_ISSUER = "ezychart-backend"  # noqa: S105  (a claim value, not a secret)
TOKEN_AUDIENCE = "ezychart"  # noqa: S105  (a claim value, not a secret)
TOKEN_LIFETIME = timedelta(hours=24)
_REQUIRED_CLAIMS = ["iss", "aud", "iat", "exp", "csrf"]
_CSRF_TOKEN_BYTES = 32

MAX_FAILED_LOGINS = 5
LOCKOUT_WINDOW = timedelta(minutes=15)


@dataclass(frozen=True)
class Session:
    token: str
    csrf_token: str


class AuthService:
    """Issues and verifies sessions for callers who know the app password, and
    locks out a client IP after repeated failed logins."""

    def __init__(self, app_password: str, jwt_secret: str, redis: Redis) -> None:
        self._app_password = app_password
        self._jwt_secret = jwt_secret
        self._redis = redis

    async def login(self, password: str, client_ip: str) -> Session:
        # The request id on these log lines joins them to the access log's caller IP.
        await self._count_attempt(client_ip)
        if not hmac.compare_digest(password, self._app_password):
            logger.warning("login failed")
            raise InvalidCredentialsError("Invalid password")
        await self._clear_attempts(client_ip)
        logger.info("login succeeded")
        return self._issue()

    def verify(self, token: str) -> Session:
        try:
            claims: dict[str, Any] = jwt.decode(
                token,
                self._jwt_secret,
                algorithms=[JWT_ALGORITHM],
                audience=TOKEN_AUDIENCE,
                issuer=TOKEN_ISSUER,
                options={"require": _REQUIRED_CLAIMS},
            )
        except jwt.ExpiredSignatureError:
            raise SessionExpiredError("Token expired") from None
        except jwt.InvalidTokenError:
            logger.warning("invalid session token rejected")
            raise InvalidSessionError("Invalid token") from None
        return Session(token=token, csrf_token=str(claims["csrf"]))

    def _issue(self) -> Session:
        csrf_token = secrets.token_urlsafe(_CSRF_TOKEN_BYTES)
        now = datetime.now(UTC)
        claims = {
            "iss": TOKEN_ISSUER,
            "aud": TOKEN_AUDIENCE,
            "iat": now,
            "exp": now + TOKEN_LIFETIME,
            "csrf": csrf_token,
        }
        token = jwt.encode(claims, self._jwt_secret, algorithm=JWT_ALGORITHM)
        return Session(token=token, csrf_token=csrf_token)

    async def _count_attempt(self, client_ip: str) -> None:
        """Count this attempt before checking the password, in one atomic step.

        Counting first is what makes the limit hold: concurrent guesses each
        take a number, and only the first MAX_FAILED_LOGINS get a password check.
        A successful login clears the count. Fails closed: if the count cannot
        be kept, nobody logs in.
        """
        key = _attempts_key(client_ip)
        try:
            async with self._redis.pipeline(transaction=True) as pipe:
                pipe.incr(key)
                pipe.expire(key, LOCKOUT_WINDOW, nx=True)
                pipe.ttl(key)
                attempts, _, ttl = await pipe.execute()
        except RedisError as err:
            raise UpstreamUnavailableError("Login is temporarily unavailable") from err
        if attempts > MAX_FAILED_LOGINS:
            logger.warning("login locked out")
            raise LoginLockedError(retry_after_seconds=max(int(ttl), 1))

    async def _clear_attempts(self, client_ip: str) -> None:
        try:
            await self._redis.delete(_attempts_key(client_ip))
        except RedisError as err:
            raise UpstreamUnavailableError("Login is temporarily unavailable") from err


def _attempts_key(client_ip: str) -> str:
    return f"login_attempts:{client_ip}"
