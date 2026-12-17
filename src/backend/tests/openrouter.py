"""Canned OpenRouter responses for respx."""

import json

import httpx


def reply(content: str) -> httpx.Response:
    return httpx.Response(
        200, json={"choices": [{"message": {"role": "assistant", "content": content}}]}
    )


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


def sse_stream(*deltas: str) -> httpx.Response:
    lines = [
        f"data: {json.dumps({'choices': [{'delta': {'content': d}}]})}\n\n"
        for d in deltas
    ]
    return httpx.Response(
        200,
        content="".join([*lines, "data: [DONE]\n\n"]).encode(),
        headers={"content-type": "text/event-stream"},
    )
