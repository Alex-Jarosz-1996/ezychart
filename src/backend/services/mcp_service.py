import asyncio
import json
from typing import Any, cast

import redis.asyncio as aioredis
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from mcp.types import TextContent

from core.settings import settings

_FMP_MCP_URL = "https://financialmodelingprep.com/mcp"
_FMP_API_KEY = settings.fmp_api_key

_CACHE_TTL_SECONDS = {"quote": 60, "marketPerformance": 120}
_DEFAULT_CACHE_TTL_SECONDS = 60

_client: Client | None = None
_lock = asyncio.Lock()
_redis: aioredis.Redis = aioredis.from_url(
    settings.redis_url or "redis://localhost:6379",
    decode_responses=True,
)


async def _get_client() -> Client:
    global _client
    if _client is not None:
        return _client
    async with _lock:
        if _client is None:
            client = Client(StreamableHttpTransport(_FMP_MCP_URL, auth=_FMP_API_KEY))
            await client.__aenter__()
            _client = client
    return _client


async def call_tool(name: str, arguments: dict[str, Any]) -> str:
    global _client
    arguments.setdefault("endpoint", name)

    cache_key = f"fmp:{name}:{json.dumps(arguments, sort_keys=True)}"
    ttl = _CACHE_TTL_SECONDS.get(name, _DEFAULT_CACHE_TTL_SECONDS)

    cached = await _redis.get(cache_key)
    if cached:
        # The client is built with decode_responses=True, so values come back as
        # str; the stub's return type is the broader bytes | str.
        return cast(str, cached)

    try:
        client = await _get_client()
        result = await client.call_tool(name, arguments)
    except Exception:
        _client = None  # force reconnect on next call
        raise

    # content blocks are a union — only TextContent carries .text. Reading it
    # unconditionally raised AttributeError whenever a tool returned an image or
    # an embedded resource.
    blocks = result.content
    first = blocks[0] if blocks else None
    text = first.text if isinstance(first, TextContent) else ""

    await _redis.setex(cache_key, ttl, text)
    return text


async def list_tools() -> list[dict[str, Any]]:
    """Tool definitions advertised by the FMP MCP server.

    routes/mcp.py has always called this, but it was never implemented — the
    route caught the resulting AttributeError and returned 502 on every request.
    """
    client = await _get_client()
    tools = await client.list_tools()
    return [
        {
            "name": t.name,
            "description": t.description,
            "inputSchema": t.inputSchema,
        }
        for t in tools
    ]
