import asyncio
import json
from collections.abc import AsyncGenerator

import httpx

from core.settings import settings
from services import mcp_service

_SYSTEM_PROMPT = (
    "You are a concise financial research assistant. "
    "Use the available tools to answer questions about stock prices, "
    "analyst consensus, and market performance. "
    "Always cite the data you retrieve. Keep answers focused and brief."
)

_OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
_OPENROUTER_HEADERS = {"Authorization": f"Bearer {settings.openrouter_api_key}"}
_REQUEST_TIMEOUT_SECONDS = 60
# Upper bound on model → tool → model round trips before streaming the answer.
_MAX_TOOL_ROUNDS = 5
_SSE_DATA_PREFIX = "data: "
_SSE_DONE = "[DONE]"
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


async def _execute_tool_call(tool_call: dict) -> dict:
    function = tool_call["function"]
    arguments = json.loads(function["arguments"])
    result = await mcp_service.call_tool(function["name"], arguments)
    return {"role": "tool", "tool_call_id": tool_call["id"], "content": result}


async def chat_stream(message: str, history: list[dict]) -> AsyncGenerator[str, None]:
    messages = [
        {"role": "system", "content": _SYSTEM_PROMPT},
        *history,
        {"role": "user", "content": message},
    ]
    model = settings.openrouter_model

    async with httpx.AsyncClient(
        timeout=_REQUEST_TIMEOUT_SECONDS, headers=_OPENROUTER_HEADERS
    ) as client:
        # Resolve tool calls with non-streaming requests (fast, structured responses).
        # Break as soon as a turn produces no tool calls — that turn's text will be
        # re-requested as a stream so the user sees tokens as they arrive.
        had_tool_calls = False
        for _ in range(_MAX_TOOL_ROUNDS):
            resp = await client.post(
                _OPENROUTER_URL,
                json={"model": model, "messages": messages, "tools": _TOOLS},
            )
            resp.raise_for_status()
            reply = resp.json()["choices"][0]["message"]

            tool_calls = reply.get("tool_calls") or []
            if not tool_calls:
                if not had_tool_calls:
                    # No tools used at all — yield the response we already have.
                    yield reply.get("content") or ""
                    return
                # Tools were used; discard this response and re-request as a stream.
                break

            had_tool_calls = True
            messages.append(reply)
            messages.extend(
                await asyncio.gather(*[_execute_tool_call(tc) for tc in tool_calls])
            )

        # Stream the final text response (tools omitted so model generates prose).
        async with client.stream(
            "POST",
            _OPENROUTER_URL,
            json={"model": model, "messages": messages, "stream": True},
        ) as stream_resp:
            stream_resp.raise_for_status()
            async for line in stream_resp.aiter_lines():
                if not line.startswith(_SSE_DATA_PREFIX):
                    continue
                data = line.removeprefix(_SSE_DATA_PREFIX)
                if data.strip() == _SSE_DONE:
                    return
                try:
                    delta = json.loads(data)["choices"][0]["delta"].get("content")
                except (json.JSONDecodeError, KeyError):
                    continue
                if delta:
                    yield delta
