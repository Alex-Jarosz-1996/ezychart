import asyncio
import json
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Literal, Protocol

import httpx
from pydantic import BaseModel, Field, ValidationError

from app.models.ai import HistoryMessage
from app.models.symbol import SYMBOL_PATTERN
from app.services.errors import UpstreamError

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
REQUEST_TIMEOUT_SECONDS = 60

_SYSTEM_PROMPT = (
    "You are a concise financial research assistant. "
    "Use the available tools to answer questions about stock prices, "
    "analyst consensus, and market performance. "
    "Always cite the data you retrieve. Keep answers focused and brief."
)
# Upper bound on model → tool → model round trips before streaming the answer.
_MAX_TOOL_ROUNDS = 5
_MAX_COMPLETION_TOKENS = 1024
_SSE_DATA_PREFIX = "data: "
_SSE_DONE = "[DONE]"
_FAILURE_MESSAGE = "AI service error"

_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "quote",
            "description": (
                "Get the current stock quote for a ticker symbol, including price, "
                "change, analyst consensus, and key trading data."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "endpoint": {"type": "string", "enum": ["quote"]},
                    "symbol": {
                        "type": "string",
                        "description": "Stock ticker symbol, e.g. AAPL, NVDA, TSLA",
                    },
                },
                "required": ["endpoint", "symbol"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "marketPerformance",
            "description": (
                "Get market-wide performance data: biggest gainers, "
                "biggest losers, or most actively traded stocks today."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "endpoint": {
                        "type": "string",
                        "enum": ["biggest-gainers", "biggest-losers", "most-active"],
                    },
                },
                "required": ["endpoint"],
            },
        },
    },
]


class QuoteArguments(BaseModel):
    endpoint: Literal["quote"] = "quote"
    symbol: str = Field(pattern=SYMBOL_PATTERN)


class MarketPerformanceArguments(BaseModel):
    endpoint: Literal["biggest-gainers", "biggest-losers", "most-active"]


# The model may only call these tools, with arguments that parse as these
# models. Anything else it asks for is refused, whatever the prompt said.
_TOOL_ARGUMENTS: dict[str, type[BaseModel]] = {
    "quote": QuoteArguments,
    "marketPerformance": MarketPerformanceArguments,
}


def _request(messages: list[dict[str, Any]], models: list[str]) -> dict[str, Any]:
    # `models` is OpenRouter's fallback list: each is tried in turn on an error.
    return {
        "models": models,
        "messages": messages,
        "max_tokens": _MAX_COMPLETION_TOKENS,
    }


class _FunctionCall(BaseModel):
    name: str
    arguments: str


class _ToolCall(BaseModel):
    id: str
    function: _FunctionCall


class _Reply(BaseModel):
    content: str | None = None
    tool_calls: list[_ToolCall] | None = None


class ToolCaller(Protocol):
    async def call_tool(self, name: str, arguments: dict[str, Any]) -> str: ...


class ModelSource(Protocol):
    async def candidates(self) -> list[str]: ...


@dataclass(frozen=True)
class Token:
    text: str

    def payload(self) -> dict[str, str]:
        return {"token": self.text}


@dataclass(frozen=True)
class ModelUsed:
    """The model that wrote the answer, which may be any of the fallbacks."""

    name: str

    def payload(self) -> dict[str, str]:
        return {"model": self.name}


type ChatEvent = Token | ModelUsed


class AiService:
    """Chat with an OpenRouter model that can look up market data."""

    def __init__(
        self, http: httpx.AsyncClient, models: ModelSource, tools: ToolCaller
    ) -> None:
        self._http = http
        self._models = models
        self._tools = tools

    async def chat_stream(
        self, message: str, history: list[HistoryMessage]
    ) -> AsyncIterator[ChatEvent]:
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": _SYSTEM_PROMPT},
            *(m.model_dump() for m in history),
            {"role": "user", "content": message},
        ]
        models = await self._models.candidates()
        try:
            async for event in self._converse(messages, models):
                yield event
        except (httpx.HTTPError, ValidationError, KeyError, IndexError) as err:
            raise UpstreamError(_FAILURE_MESSAGE) from err

    async def _converse(
        self, messages: list[dict[str, Any]], models: list[str]
    ) -> AsyncIterator[ChatEvent]:
        # Resolve tool calls with non-streaming requests. Break as soon as a turn
        # produces no tool calls — that turn's text is re-requested as a stream
        # so the user sees tokens as they arrive.
        had_tool_calls = False
        for _ in range(_MAX_TOOL_ROUNDS):
            model, raw_reply = await self._complete(messages, models)
            reply = _Reply.model_validate(raw_reply)
            if not reply.tool_calls:
                if not had_tool_calls:
                    if model:
                        yield ModelUsed(model)
                    yield Token(reply.content or "")
                    return
                break

            had_tool_calls = True
            messages.append(raw_reply)
            messages.extend(
                await asyncio.gather(*(self._run_tool(tc) for tc in reply.tool_calls))
            )

        # Tools omitted so the model writes prose rather than another call.
        async for event in self._stream(messages, models):
            yield event

    async def _complete(
        self, messages: list[dict[str, Any]], models: list[str]
    ) -> tuple[str | None, dict[str, Any]]:
        resp = await self._http.post(
            OPENROUTER_URL, json=_request(messages, models) | {"tools": _TOOLS}
        )
        resp.raise_for_status()
        body = resp.json()
        reply: dict[str, Any] = body["choices"][0]["message"]
        return body.get("model"), reply

    async def _stream(
        self, messages: list[dict[str, Any]], models: list[str]
    ) -> AsyncIterator[ChatEvent]:
        model_reported = False
        async with self._http.stream(
            "POST", OPENROUTER_URL, json=_request(messages, models) | {"stream": True}
        ) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line.startswith(_SSE_DATA_PREFIX):
                    continue
                data = line.removeprefix(_SSE_DATA_PREFIX)
                if data.strip() == _SSE_DONE:
                    return
                try:
                    chunk = json.loads(data)
                    delta = chunk["choices"][0]["delta"].get("content")
                except (json.JSONDecodeError, KeyError, IndexError):
                    continue
                if not model_reported and chunk.get("model"):
                    model_reported = True
                    yield ModelUsed(chunk["model"])
                if delta:
                    yield Token(delta)

    async def _run_tool(self, call: _ToolCall) -> dict[str, Any]:
        return {
            "role": "tool",
            "tool_call_id": call.id,
            "content": await self._tool_result(call.function),
        }

    async def _tool_result(self, function: _FunctionCall) -> str:
        arguments_model = _TOOL_ARGUMENTS.get(function.name)
        if arguments_model is None:
            return f"Error: there is no tool named {function.name!r}."
        try:
            arguments = arguments_model.model_validate_json(function.arguments)
        except ValidationError:
            return f"Error: invalid arguments for {function.name!r}."
        return await self._tools.call_tool(function.name, arguments.model_dump())
