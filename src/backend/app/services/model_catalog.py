import asyncio
import logging
import time
from collections.abc import Callable
from decimal import Decimal

import httpx
from pydantic import BaseModel, ValidationError

from app.services.errors import UpstreamError

logger = logging.getLogger(__name__)

MODELS_URL = "https://openrouter.ai/api/v1/models"
CATALOG_TTL_SECONDS = 6 * 60 * 60
RETRY_AFTER_FAILURE_SECONDS = 5 * 60
# OpenRouter rejects a fallback list longer than this.
MAX_CANDIDATES = 3
# OpenRouter's convention for a model's free variant; only these stay free when a
# fallback is used, since a paid fallback would be billed.
_FREE_SUFFIX = ":free"
# Every parameter the chat sends. Tool-call-only models lack max_tokens, which
# keeps out models that can't write the answer itself.
_REQUIRED_PARAMETERS = frozenset({"tools", "max_tokens"})
# A "~" id is an alias for another entry, so listing both would waste a slot.
_ALIAS_PREFIX = "~"


class _Pricing(BaseModel):
    prompt: Decimal
    completion: Decimal


class _CatalogEntry(BaseModel):
    id: str
    context_length: int = 0
    created: int = 0
    pricing: _Pricing
    supported_parameters: list[str] = []
    expiration_date: str | None = None

    def is_usable_for_free(self) -> bool:
        return (
            not self.id.startswith(_ALIAS_PREFIX)
            and self.id.endswith(_FREE_SUFFIX)
            and self.pricing.prompt == 0
            and self.pricing.completion == 0
            and _REQUIRED_PARAMETERS.issubset(self.supported_parameters)
            and self.expiration_date is None
        )


class _Catalog(BaseModel):
    data: list[_CatalogEntry]


class FreeModelCatalog:
    """OpenRouter's free models that can call tools and write answers, best first.

    Read from OpenRouter's public list and kept for a few hours, so a retired
    model drops out without a config change. A pinned model, if set, goes first,
    unless the catalog shows it has been retired.
    """

    def __init__(
        self,
        http: httpx.AsyncClient,
        pinned: str = "",
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._http = http
        self._pinned = pinned
        self._clock = clock
        self._free: list[str] = []
        self._pin_retired = False
        self._refresh_due: float | None = None
        self._lock = asyncio.Lock()

    async def candidates(self) -> list[str]:
        await self._refresh_if_due()
        pinned = [self._pinned] if self._pinned and not self._pin_retired else []
        ranked = pinned + [m for m in self._free if m != self._pinned]
        if not ranked:
            raise UpstreamError("No free AI model is available")
        return ranked[:MAX_CANDIDATES]

    def _is_due(self) -> bool:
        return self._refresh_due is None or self._clock() >= self._refresh_due

    async def _refresh_if_due(self) -> None:
        if not self._is_due():
            return
        async with self._lock:
            if not self._is_due():
                return
            try:
                await self._fetch()
                self._refresh_due = self._clock() + CATALOG_TTL_SECONDS
            except (httpx.HTTPError, ValidationError) as err:
                logger.warning("OpenRouter model list unavailable", exc_info=err)
                self._refresh_due = self._clock() + RETRY_AFTER_FAILURE_SECONDS

    async def _fetch(self) -> None:
        resp = await self._http.get(MODELS_URL)
        resp.raise_for_status()
        catalog = _Catalog.model_validate(resp.json()).data
        free = [m for m in catalog if m.is_usable_for_free()]
        free.sort(key=lambda m: (m.context_length, m.created), reverse=True)
        self._free = [m.id for m in free]
        self._pin_retired = bool(self._pinned) and all(
            m.id != self._pinned for m in catalog
        )
        if self._pin_retired:
            logger.warning(
                "OPENROUTER_MODEL %s is not in OpenRouter's catalog; ignoring it",
                self._pinned,
            )
