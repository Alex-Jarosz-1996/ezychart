import logging

from fastapi import APIRouter, Depends, Request, status

from app.middleware.rate_limit import limiter
from app.models.log import LogEntry
from app.routes.dependencies import get_current_user

# Named for its source, not this module: these lines are the frontend's own logs.
_frontend = logging.getLogger("frontend")
router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.post("/log", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
@limiter.limit("60/minute")
async def receive_log(request: Request, body: LogEntry) -> None:
    """Accept structured log events from the frontend.

    Caller context is nested under a single ``context`` field rather than spread
    across the record. Spreading it let a caller set keys the JSON formatter
    emits itself — ``ts``, ``level``, ``logger``, ``source`` — and overwrite
    them, so a routine event could be dressed up as a CRITICAL from another
    logger at another time. Nesting makes that collision impossible, and keeps
    reserved LogRecord attribute names such as ``name`` or ``args`` from raising
    a KeyError and turning the request into a 500.
    """
    _frontend.log(
        body.level.severity,
        body.message,
        extra={"source": "frontend", "context": body.context},
    )
