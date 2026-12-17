import json
from typing import Any

import httpx
import pytest

from app.services.ai import OPENROUTER_URL, AiService
from tests.conftest import TEST_MODEL, FakeTools
from tests.openrouter import reply, sse_stream, tool_call_reply

pytestmark = pytest.mark.anyio


@pytest.fixture
async def ai_service(fake_tools):
    async with httpx.AsyncClient() as http:
        yield AiService(http, TEST_MODEL, fake_tools)


async def _chat(service: AiService) -> str:
    return "".join([chunk async for chunk in service.chat_stream("question", [])])


def _tool_message(request: httpx.Request) -> dict[str, Any]:
    messages = json.loads(request.content)["messages"]
    return next(m for m in messages if m["role"] == "tool")


async def test_allowed_tool_runs_with_parsed_arguments(
    respx_mock, ai_service, fake_tools: FakeTools
):
    respx_mock.post(OPENROUTER_URL).mock(
        side_effect=[
            tool_call_reply("quote", '{"symbol": "AAPL"}'),
            reply("discarded"),
            sse_stream("answer"),
        ]
    )

    assert await _chat(ai_service) == "answer"
    assert fake_tools.calls == [("quote", {"endpoint": "quote", "symbol": "AAPL"})]


async def test_unknown_tool_is_refused_without_calling_it(
    respx_mock, ai_service, fake_tools: FakeTools
):
    route = respx_mock.post(OPENROUTER_URL).mock(
        side_effect=[
            tool_call_reply("deleteEverything", "{}"),
            reply("discarded"),
            sse_stream("sorry"),
        ]
    )

    await _chat(ai_service)

    assert fake_tools.calls == []
    assert "no tool named" in _tool_message(route.calls[1].request)["content"]


@pytest.mark.parametrize(
    "arguments",
    [
        '{"symbol": "AAPL; DROP TABLE"}',
        '{"symbol": "' + "A" * 11 + '"}',
        "not json",
        '{"endpoint": "biggest-gainers"}',
    ],
)
async def test_invalid_tool_arguments_are_refused(
    respx_mock, ai_service, fake_tools: FakeTools, arguments
):
    route = respx_mock.post(OPENROUTER_URL).mock(
        side_effect=[
            tool_call_reply("quote", arguments),
            reply("discarded"),
            sse_stream("sorry"),
        ]
    )

    await _chat(ai_service)

    assert fake_tools.calls == []
    assert "invalid arguments" in _tool_message(route.calls[1].request)["content"]


async def test_every_request_caps_completion_tokens(respx_mock, ai_service):
    route = respx_mock.post(OPENROUTER_URL).mock(return_value=reply("ok"))

    await _chat(ai_service)

    assert json.loads(route.calls.last.request.content)["max_tokens"] > 0
