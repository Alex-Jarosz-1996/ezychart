from fastapi import APIRouter, Request, Response, status

from app.middleware.rate_limit import client_ip, limiter
from app.models.auth import LoginRequest, SessionResponse
from app.routes.dependencies import SESSION_COOKIE, ServicesDep, SessionDep
from app.services.auth import TOKEN_LIFETIME

# Public by design: logging in is how a caller gets a session.
router = APIRouter(prefix="/api/auth")


@router.post("/login", response_model=SessionResponse)
@limiter.limit("5/minute")
async def login(
    request: Request, response: Response, body: LoginRequest, services: ServicesDep
) -> SessionResponse:
    session = await services.auth.login(body.password, client_ip(request))
    response.set_cookie(
        SESSION_COOKIE,
        session.token,
        max_age=int(TOKEN_LIFETIME.total_seconds()),
        path="/",
        secure=True,
        httponly=True,
        samesite="strict",
    )
    return SessionResponse(csrf_token=session.csrf_token)


@router.get("/session", response_model=SessionResponse)
def session(current: SessionDep) -> SessionResponse:
    """Lets the frontend, which cannot read the httpOnly cookie, ask whether it
    is logged in, and recover the CSRF token after a page reload."""
    return SessionResponse(csrf_token=current.csrf_token)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def logout(response: Response) -> None:
    # Clearing a cookie needs no session: it changes nothing but the caller's own browser.
    response.delete_cookie(
        SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="strict"
    )
