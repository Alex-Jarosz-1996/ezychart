import json
import logging
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from app.middleware.rate_limit import limiter
from app.models.ai import ChatRequest
from app.routes.dependencies import ServicesDep, get_current_user
from app.services.ai import AiService
from app.services.errors import ServiceError

logger = logging.getLogger(__name__)
_FAILURE_EVENT = {"error": "AI service error"}
router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


def _event(payload: dict[str, str]) -> str:
    return f"data: {json.dumps(payload)}\n\n"


async def _event_stream(ai: AiService, body: ChatRequest) -> AsyncIterator[str]:
    # Headers are already sent once streaming starts, so a failure becomes an
    # error event rather than a status code. [DONE] always closes the stream.
    try:
        async for chunk in ai.chat_stream(body.message, body.history):
            yield _event({"token": chunk})
    except ServiceError as err:
        logger.warning("AI chat failed: %s", err.message, exc_info=err)
        yield _event(_FAILURE_EVENT)
    finally:
        yield "data: [DONE]\n\n"


# A stream has no response body to model.
@router.post("/chat", response_model=None)
@limiter.limit("10/minute")
async def post_chat(
    request: Request, body: ChatRequest, services: ServicesDep
) -> StreamingResponse:
    return StreamingResponse(
        _event_stream(services.ai, body), media_type="text/event-stream"
    )
