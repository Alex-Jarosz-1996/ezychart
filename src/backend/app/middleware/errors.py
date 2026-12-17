import logging
from typing import cast

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse

from app.services.errors import (
    InvalidCredentialsError,
    InvalidSessionError,
    LoginLockedError,
    NotFoundError,
    RateLimitedError,
    ServiceError,
    SessionExpiredError,
    UpstreamError,
    UpstreamUnavailableError,
)

logger = logging.getLogger(__name__)

_STATUS_CODES: dict[type[ServiceError], int] = {
    InvalidCredentialsError: status.HTTP_401_UNAUTHORIZED,
    InvalidSessionError: status.HTTP_401_UNAUTHORIZED,
    SessionExpiredError: status.HTTP_401_UNAUTHORIZED,
    LoginLockedError: status.HTTP_429_TOO_MANY_REQUESTS,
    NotFoundError: status.HTTP_404_NOT_FOUND,
    RateLimitedError: status.HTTP_429_TOO_MANY_REQUESTS,
    UpstreamError: status.HTTP_502_BAD_GATEWAY,
    UpstreamUnavailableError: status.HTTP_503_SERVICE_UNAVAILABLE,
}


async def _service_error_handler(request: Request, exc: Exception) -> JSONResponse:
    # Starlette types handlers as taking Exception; this one is only ever
    # registered for ServiceError.
    error = cast(ServiceError, exc)
    status_code = _STATUS_CODES[type(error)]
    if status_code >= status.HTTP_500_INTERNAL_SERVER_ERROR:
        logger.warning(
            "provider failure on %s: %s",
            request.url.path,
            error.message,
            exc_info=error,
        )
    return JSONResponse(
        {"detail": error.message}, status_code=status_code, headers=error.headers
    )


def register_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ServiceError, _service_error_handler)
