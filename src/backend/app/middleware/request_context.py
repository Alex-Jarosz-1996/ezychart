import logging
import secrets
import time
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response

from app.utils.logging import request_id

_REQUEST_ID_BYTES = 6
_UNLOGGED_PATHS = {"/health"}

_access = logging.getLogger("access")


def register_request_context(app: FastAPI) -> None:
    """Tag every request with an id, put it in every log line, and log access."""

    @app.middleware("http")
    async def _request_context(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        rid = request.headers.get("X-Request-ID") or secrets.token_hex(
            _REQUEST_ID_BYTES
        )
        token = request_id.set(rid)
        started = time.perf_counter()
        try:
            response = await call_next(request)
            if request.url.path not in _UNLOGGED_PATHS:
                _access.info(
                    "http",
                    extra={
                        "method": request.method,
                        "path": request.url.path,
                        "status": response.status_code,
                        "ms": round((time.perf_counter() - started) * 1000, 1),
                        "ip": request.headers.get("X-Real-IP")
                        or getattr(request.client, "host", "-"),
                    },
                )
            response.headers["X-Request-ID"] = rid
            return response
        finally:
            request_id.reset(token)
