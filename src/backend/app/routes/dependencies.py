import hmac
import logging
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status

from app.config import Settings, get_settings
from app.services.auth import Session
from app.services.container import Services

logger = logging.getLogger(__name__)

# The browser holds the session in this cookie and echoes the CSRF token from
# the login response in this header. The gateway and backtest service read the
# same names.
SESSION_COOKIE = "__Host-ezychart_session"
CSRF_HEADER = "X-CSRF-Token"
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

SettingsDep = Annotated[Settings, Depends(get_settings)]


def _services(request: Request) -> Services:
    services: Services = request.app.state.services
    return services


ServicesDep = Annotated[Services, Depends(_services)]


def current_session(request: Request, services: ServicesDep) -> Session:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated"
        )
    return services.auth.verify(token)


SessionDep = Annotated[Session, Depends(current_session)]


def get_current_user(request: Request, session: SessionDep) -> None:
    """Require a valid session, and on writes a CSRF header matching it.

    A cross-site page can make the browser send the cookie, but cannot read the
    CSRF token, so it cannot forge the header.
    """
    if request.method in _SAFE_METHODS:
        return
    sent = request.headers.get(CSRF_HEADER, "")
    if not hmac.compare_digest(sent.encode(), session.csrf_token.encode()):
        logger.warning("csrf check failed on %s", request.url.path)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CSRF token missing or invalid",
        )
