from typing import Any

import httpx
import pytest

from app.services.errors import UpstreamError
from app.services.model_catalog import (
    CATALOG_TTL_SECONDS,
    MODELS_URL,
    RETRY_AFTER_FAILURE_SECONDS,
    FreeModelCatalog,
)

pytestmark = pytest.mark.anyio


def entry(model_id: str, **overrides: Any) -> dict[str, Any]:
    """A free, tool-capable catalog entry; overrides replace fields."""
    return {
        "id": model_id,
        "context_length": 128_000,
        "created": 1_700_000_000,
        "pricing": {"prompt": "0", "completion": "0"},
        "supported_parameters": ["tools", "max_tokens", "temperature"],
        "expiration_date": None,
    } | overrides


def catalog_response(*entries: dict[str, Any]) -> httpx.Response:
    return httpx.Response(200, json={"data": list(entries)})


class FakeClock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
async def http():
    async with httpx.AsyncClient() as client:
        yield client


async def test_keeps_only_free_models_that_take_every_parameter_sent_and_stay(
    respx_mock, http
):
    respx_mock.get(MODELS_URL).mock(
        return_value=catalog_response(
            entry("good/model:free"),
            entry("paid/model:free", pricing={"prompt": "0.000001", "completion": "0"}),
            entry("no-tools/model:free", supported_parameters=["max_tokens"]),
            entry("tool-calls-only/model:free", supported_parameters=["tools"]),
            entry("retiring/model:free", expiration_date="2027-01-31"),
            entry("router/without-free-suffix"),
            entry("~alias/latest:free"),
        )
    )

    assert await FreeModelCatalog(http).candidates() == ["good/model:free"]


async def test_ranks_by_context_length_then_newest_and_offers_three(respx_mock, http):
    respx_mock.get(MODELS_URL).mock(
        return_value=catalog_response(
            entry("small/model:free", context_length=32_000),
            entry("big-old/model:free", context_length=1_000_000, created=1),
            entry("big-new/model:free", context_length=1_000_000, created=2),
            entry("mid/model:free", context_length=256_000),
        )
    )

    assert await FreeModelCatalog(http).candidates() == [
        "big-new/model:free",
        "big-old/model:free",
        "mid/model:free",
    ]


async def test_a_pinned_model_goes_first_without_repeating(respx_mock, http):
    respx_mock.get(MODELS_URL).mock(
        return_value=catalog_response(
            entry("a/model:free", context_length=2),
            entry("pinned/model:free", context_length=1),
        )
    )

    catalog = FreeModelCatalog(http, pinned="pinned/model:free")

    assert await catalog.candidates() == ["pinned/model:free", "a/model:free"]


async def test_a_pinned_model_missing_from_the_catalog_is_left_out(respx_mock, http):
    respx_mock.get(MODELS_URL).mock(
        return_value=catalog_response(entry("a/model:free"))
    )

    catalog = FreeModelCatalog(http, pinned="retired/model")

    assert await catalog.candidates() == ["a/model:free"]


async def test_a_pinned_paid_model_is_kept(respx_mock, http):
    paid = {"prompt": "0.000001", "completion": "0.000002"}
    respx_mock.get(MODELS_URL).mock(
        return_value=catalog_response(
            entry("a/model:free"), entry("paid/model", pricing=paid)
        )
    )

    catalog = FreeModelCatalog(http, pinned="paid/model")

    assert await catalog.candidates() == ["paid/model", "a/model:free"]


async def test_reuses_the_catalog_until_it_expires(respx_mock, http, clock):
    route = respx_mock.get(MODELS_URL).mock(
        side_effect=[
            catalog_response(entry("first/model:free")),
            catalog_response(entry("second/model:free")),
        ]
    )
    catalog = FreeModelCatalog(http, clock=clock)

    await catalog.candidates()
    clock.now = CATALOG_TTL_SECONDS - 1
    assert await catalog.candidates() == ["first/model:free"]

    clock.now = CATALOG_TTL_SECONDS
    assert await catalog.candidates() == ["second/model:free"]
    assert route.call_count == 2


async def test_a_failed_refresh_keeps_the_last_list_and_waits_before_retrying(
    respx_mock, http, clock
):
    route = respx_mock.get(MODELS_URL).mock(
        side_effect=[
            catalog_response(entry("known/model:free")),
            httpx.Response(503),
            catalog_response(entry("fresh/model:free")),
        ]
    )
    catalog = FreeModelCatalog(http, clock=clock)
    await catalog.candidates()

    clock.now = CATALOG_TTL_SECONDS
    assert await catalog.candidates() == ["known/model:free"]
    clock.now += RETRY_AFTER_FAILURE_SECONDS - 1
    assert await catalog.candidates() == ["known/model:free"]
    assert route.call_count == 2

    clock.now += 1
    assert await catalog.candidates() == ["fresh/model:free"]


async def test_falls_back_to_the_pinned_model_when_the_catalog_is_unreachable(
    respx_mock, http
):
    respx_mock.get(MODELS_URL).mock(side_effect=httpx.ConnectError("down"))

    catalog = FreeModelCatalog(http, pinned="pinned/model")

    assert await catalog.candidates() == ["pinned/model"]


async def test_no_free_model_and_no_pin_is_an_upstream_error(respx_mock, http):
    respx_mock.get(MODELS_URL).mock(return_value=catalog_response())

    with pytest.raises(UpstreamError):
        await FreeModelCatalog(http).candidates()
