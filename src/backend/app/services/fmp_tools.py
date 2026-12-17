import asyncio
import json
from contextlib import AsyncExitStack
from typing import Any, cast

import httpx
import redis.asyncio as aioredis
from fastmcp import Client
from fastmcp.client.transports import StreamableHttpTransport
from fastmcp.exceptions import ClientError, FastMCPError
from mcp.shared.exceptions import McpError
from mcp.types import TextContent
from redis.exceptions import RedisError

from app.services.errors import UpstreamError

FMP_MCP_URL = "https://financialmodelingprep.com/mcp"

_CACHE_TTL_SECONDS = {"quote": 60, "marketPerformance": 120}
_DEFAULT_CACHE_TTL_SECONDS = 60
_VENDOR_ERRORS = (FastMCPError, ClientError, McpError, httpx.HTTPError, RedisError)


class FmpTools:
    """Calls tools on FMP's MCP server, caching each result in Redis.

    The MCP session is opened on first use and reopened after a failure.
    """

    def __init__(self, cache: aioredis.Redis, api_key: str) -> None:
        self._cache = cache
        self._api_key = api_key
        self._client: Client[StreamableHttpTransport] | None = None
        self._session_scope = AsyncExitStack()
        self._lock = asyncio.Lock()

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> str:
        try:
            return await self._call_cached(name, {"endpoint": name} | arguments)
        except _VENDOR_ERRORS as err:
            await self._discard_session()
            raise UpstreamError("FMP tools unavailable") from err

    async def _call_cached(self, name: str, arguments: dict[str, Any]) -> str:
        cache_key = f"fmp:{name}:{json.dumps(arguments, sort_keys=True)}"

        cached = await self._cache.get(cache_key)
        if cached:
            # decode_responses=True means values come back as str; the stub's
            # return type is the broader bytes | str.
            return cast(str, cached)

        client = await self._session()
        result = await client.call_tool(name, arguments)

        # Only TextContent carries .text; images and resources yield nothing.
        first = result.content[0] if result.content else None
        text = first.text if isinstance(first, TextContent) else ""

        ttl = _CACHE_TTL_SECONDS.get(name, _DEFAULT_CACHE_TTL_SECONDS)
        await self._cache.setex(cache_key, ttl, text)
        return text

    async def aclose(self) -> None:
        await self._discard_session()

    async def _session(self) -> Client[StreamableHttpTransport]:
        async with self._lock:
            if self._client is not None:
                return self._client
            client = Client(StreamableHttpTransport(FMP_MCP_URL, auth=self._api_key))
            # Client.__aenter__ is untyped, but it opens and returns this client.
            await self._session_scope.enter_async_context(client)
            self._client = client
            return client

    async def _discard_session(self) -> None:
        async with self._lock:
            self._client = None
            scope, self._session_scope = self._session_scope, AsyncExitStack()
        await scope.aclose()
