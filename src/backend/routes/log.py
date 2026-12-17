import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, field_validator

from core.dependencies import get_current_user
from core.limiter import limiter

logger = logging.getLogger("frontend")
router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])

_LEVEL_MAP = {"info": logging.INFO, "warn": logging.WARNING, "error": logging.ERROR}

# Bounds on caller-supplied context. The values are generous enough for what the
# frontend actually sends — ErrorBoundary truncates stacks at 500 characters —
# while capping a single entry at roughly 15 KB.
_MAX_CONTEXT_KEYS = 25
_MAX_KEY_LENGTH = 64
_MAX_VALUE_LENGTH = 512


class _LogEntry(BaseModel):
    level: Literal["info", "warn", "error"] = "info"
    message: str = Field(..., max_length=500)
    context: dict[str, Any] = {}

    @field_validator("context")
    @classmethod
    def _bound_context(cls, value: dict[str, Any]) -> dict[str, Any]:
        """Cap the size of caller-supplied context.

        Unbounded, a single request could write a multi-megabyte log line. With
        Docker's rotation set to 10 MB across 5 files, a couple of dozen of
        those would roll every other log off disk.
        """
        bounded: dict[str, Any] = {}
        for key, item in list(value.items())[:_MAX_CONTEXT_KEYS]:
            name = str(key)[:_MAX_KEY_LENGTH]
            if item is None or isinstance(item, (bool, int, float)):
                bounded[name] = item
            else:
                # Lists, dicts and anything else become bounded strings rather
                # than arbitrarily deep structures in the log record.
                bounded[name] = str(item)[:_MAX_VALUE_LENGTH]
        return bounded


@router.post("/log", status_code=204)
@limiter.limit("60/minute")
async def receive_log(request: Request, body: _LogEntry):
    """Accept structured log events from the frontend.

    Caller context is nested under a single ``context`` field rather than spread
    across the record. Spreading it let a caller set keys the JSON formatter
    emits itself — ``ts``, ``level``, ``logger``, ``source`` — and overwrite
    them, so a routine event could be dressed up as a CRITICAL from another
    logger at another time. Nesting makes that collision impossible, and keeps
    reserved LogRecord attribute names such as ``name`` or ``args`` from raising
    a KeyError and turning the request into a 500.
    """
    logger.log(
        _LEVEL_MAP[body.level],
        body.message,
        extra={"source": "frontend", "context": body.context},
    )
