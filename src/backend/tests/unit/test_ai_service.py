import json
from typing import Any

import httpx
import pytest

from app.services.ai import OPENROUTER_URL, AiService, ChatEvent
from tests.conftest import TEST_MODEL, FakeModels, FakeTools
from tests.openrouter import reply, sse_stream, tool_call_reply

pytestmark = pytest.mark.anyio


@pytest.fixture
async def ai_service(fake_tools):
    async with httpx.AsyncClient() as http:
        yield AiService(http, FakeModels([TEST_MODEL]), fake_tools)


async def _events(service: AiService) -> list[ChatEvent]:
    return [event async for event in service.chat_stream("question", [])]


async def _chat(service: AiService) -> str:
    return "".join(event.payload().get("token", "") for event in await _events(service))


def _models_used(events: list[ChatEvent]) -> list[str]:
    return [e.payload()["model"] for e in events if "model" in e.payload()]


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


async def test_requests_offer_the_candidate_models_as_fallbacks(respx_mock, fake_tools):
    route = respx_mock.post(OPENROUTER_URL).mock(return_value=reply("ok"))
    candidates = ["first/model:free", "second/model:free"]

    async with httpx.AsyncClient() as http:
        await _chat(AiService(http, FakeModels(candidates), fake_tools))

    body = json.loads(route.calls.last.request.content)
    assert body["models"] == candidates
    assert "model" not in body


async def test_reports_the_model_that_answered_directly(respx_mock, ai_service):
    respx_mock.post(OPENROUTER_URL).mock(
        return_value=reply("ok", model="answering/model:free")
    )

    events = await _events(ai_service)

    assert _models_used(events) == ["answering/model:free"]


async def test_reports_the_model_that_streamed_the_answer_once(respx_mock, ai_service):
    respx_mock.post(OPENROUTER_URL).mock(
        side_effect=[
            tool_call_reply("quote", '{"symbol": "AAPL"}'),
            reply("discarded"),
            sse_stream("an", "swer", model="streaming/model:free"),
        ]
    )

    events = await _events(ai_service)

    assert _models_used(events) == ["streaming/model:free"]
