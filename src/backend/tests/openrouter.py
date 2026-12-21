"""Canned OpenRouter responses for respx."""

import json

import httpx


def reply(content: str, model: str | None = None) -> httpx.Response:
    body: dict[str, object] = {
        "choices": [{"message": {"role": "assistant", "content": content}}]
    }
    if model:
        body["model"] = model
    return httpx.Response(200, json=body)


def tool_call_reply(name: str, arguments: str) -> httpx.Response:
    """A reply asking for one tool call; arguments are raw JSON, as models send."""
    message = {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            {
                "id": "call_1",
                "type": "function",
                "function": {"name": name, "arguments": arguments},
            }
        ],
    }
    return httpx.Response(200, json={"choices": [{"message": message}]})


def sse_stream(*deltas: str, model: str | None = None) -> httpx.Response:
    def chunk(delta: str) -> dict[str, object]:
        body: dict[str, object] = {"choices": [{"delta": {"content": delta}}]}
        return body | {"model": model} if model else body

    lines = [f"data: {json.dumps(chunk(d))}\n\n" for d in deltas]
    return httpx.Response(
        200,
        content="".join([*lines, "data: [DONE]\n\n"]).encode(),
        headers={"content-type": "text/event-stream"},
    )
