from datetime import date, timedelta

import httpx
import pytest

from app.services.charts import (
    FMP_EOD_FULL_URL,
    FMP_EOD_URL,
    STOCKDATA_INTRADAY_URL,
    ChartService,
)
from app.services.errors import NotFoundError, UpstreamError, UpstreamUnavailableError
from tests.conftest import MOCK_FMP_EOD, MOCK_FMP_EOD_FULL, MOCK_STOCKDATA_INTRADAY


@pytest.fixture
def chart_service():
    with httpx.Client() as http:
        yield ChartService(http, "fmp_key", "stockdata_key")


# --- get_eod ---


def test_get_eod_normalises_response(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(
        return_value=httpx.Response(200, json=MOCK_FMP_EOD)
    )

    result = chart_service.get_eod("aapl", "1y").model_dump()

    assert result["symbol"] == "AAPL"
    assert result["range"] == "1y"
    # service sorts ascending; oldest entry is first
    assert result["data"][0]["date"] == "2024-01-02"
    assert result["data"][0]["price"] == 187.0
    assert result["data"][0]["volume"] == 50000000


def test_get_eod_returns_chronological_order(respx_mock, chart_service):
    # service should sort ascending regardless of FMP input order
    respx_mock.get(FMP_EOD_URL).mock(
        return_value=httpx.Response(200, json=MOCK_FMP_EOD)
    )

    result = chart_service.get_eod("AAPL").model_dump()

    dates = [row["date"] for row in result["data"]]
    assert dates == sorted(dates)


def test_get_eod_slices_to_requested_range(respx_mock, chart_service):
    # FMP newest-first: day 10 is most recent, day 1 is oldest
    # Requesting "1w" (7) takes the first 7 entries = days 10 down to 4
    many_days = [
        {
            "symbol": "AAPL",
            "date": f"2024-01-{i:02d}",
            "price": 150.0 + i,
            "volume": 1000000,
        }
        for i in range(10, 0, -1)
    ]
    respx_mock.get(FMP_EOD_URL).mock(return_value=httpx.Response(200, json=many_days))

    result = chart_service.get_eod("AAPL", "1w").model_dump()

    assert len(result["data"]) == 7
    assert result["data"][0]["date"] == "2024-01-04"
    assert result["data"][-1]["date"] == "2024-01-10"


def _weekday_rows(newest: date, count: int) -> list[dict[str, object]]:
    """FMP-style rows, newest first, one per weekday: markets skip weekends."""
    days = (newest - timedelta(days=offset) for offset in range(count * 2))
    weekdays = [day for day in days if day.weekday() < 5][:count]
    return [
        {"symbol": "AAPL", "date": day.isoformat(), "price": 150.0, "volume": 1}
        for day in weekdays
    ]


@pytest.mark.parametrize(
    ("rng", "expected_oldest"),
    [
        # Friday 2024-06-14 back 7 calendar days: Monday to Friday, five rows.
        ("1w", "2024-06-10"),
        ("1y", "2023-06-16"),
    ],
)
def test_get_eod_range_counts_calendar_days_back_from_newest(
    respx_mock, chart_service, rng, expected_oldest
):
    rows = _weekday_rows(date(2024, 6, 14), 600)
    respx_mock.get(FMP_EOD_URL).mock(return_value=httpx.Response(200, json=rows))

    data = chart_service.get_eod("AAPL", rng).model_dump()["data"]

    assert data[0]["date"] == expected_oldest
    assert data[-1]["date"] == "2024-06-14"


def test_get_eod_candle_range_counts_calendar_days(respx_mock, chart_service):
    rows = [
        row | {"open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0}
        for row in _weekday_rows(date(2024, 6, 14), 30)
    ]
    respx_mock.get(FMP_EOD_FULL_URL).mock(return_value=httpx.Response(200, json=rows))

    data = chart_service.get_eod_candle("AAPL", "1w").model_dump()["data"]

    assert [row["date"] for row in data] == [
        "2024-06-10",
        "2024-06-11",
        "2024-06-12",
        "2024-06-13",
        "2024-06-14",
    ]


def test_get_eod_max_range_returns_all_data(respx_mock, chart_service):
    many_days = [
        {
            "symbol": "AAPL",
            "date": f"2024-01-{i:02d}",
            "price": 150.0,
            "volume": 1000000,
        }
        for i in range(10, 0, -1)
    ]
    respx_mock.get(FMP_EOD_URL).mock(return_value=httpx.Response(200, json=many_days))

    result = chart_service.get_eod("AAPL", "max").model_dump()

    assert len(result["data"]) == 10


def test_get_eod_passthrough_price_and_volume(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(
        return_value=httpx.Response(
            200,
            json=[
                {
                    "symbol": "AAPL",
                    "date": "2021-08-24",
                    "price": 149.62,
                    "volume": 48606428,
                }
            ],
        )
    )

    result = chart_service.get_eod("AAPL").model_dump()

    assert result["data"][0]["price"] == 149.62
    assert result["data"][0]["volume"] == 48606428
    assert "open" not in result["data"][0]
    assert "close" not in result["data"][0]


def test_get_eod_uppercases_symbol(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(
        return_value=httpx.Response(200, json=MOCK_FMP_EOD)
    )

    result = chart_service.get_eod("aapl").model_dump()

    assert result["symbol"] == "AAPL"


def test_get_eod_filters_rows_missing_date(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(
        return_value=httpx.Response(
            200,
            json=[
                {
                    "symbol": "AAPL",
                    "date": "2024-01-03",
                    "price": 189.0,
                    "volume": 1000000,
                },
                {"symbol": "AAPL", "price": 188.0, "volume": 900000},  # no date key
            ],
        )
    )

    result = chart_service.get_eod("AAPL").model_dump()

    assert len(result["data"]) == 1
    assert result["data"][0]["date"] == "2024-01-03"


def test_get_eod_raises_404_on_non_list_response(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(
        return_value=httpx.Response(200, json={"error": "unknown symbol"})
    )

    with pytest.raises(NotFoundError):
        chart_service.get_eod("AAPL")


def test_get_eod_raises_404_on_empty_response(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(return_value=httpx.Response(200, json=[]))

    with pytest.raises(NotFoundError):
        chart_service.get_eod("ZZZZZ")


def test_get_eod_raises_502_on_upstream_error(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(
        return_value=httpx.Response(500, json={"error": "internal"})
    )

    with pytest.raises(UpstreamError):
        chart_service.get_eod("AAPL")


def test_get_eod_raises_503_on_network_error(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_URL).mock(side_effect=httpx.ConnectError("unreachable"))

    with pytest.raises(UpstreamUnavailableError):
        chart_service.get_eod("AAPL")


# --- get_eod_candle ---


def test_get_eod_candle_normalises_response(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_FULL_URL).mock(
        return_value=httpx.Response(200, json=MOCK_FMP_EOD_FULL)
    )

    result = chart_service.get_eod_candle("aapl", "1y").model_dump()

    assert result["symbol"] == "AAPL"
    assert result["range"] == "1y"
    # sorted ascending; oldest entry first
    assert result["data"][0]["date"] == "2024-01-02"
    assert result["data"][0]["open"] == 185.52
    assert result["data"][0]["close"] == 185.64
    assert "price" not in result["data"][0]


def test_get_eod_candle_returns_chronological_order(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_FULL_URL).mock(
        return_value=httpx.Response(200, json=MOCK_FMP_EOD_FULL)
    )

    result = chart_service.get_eod_candle("AAPL").model_dump()

    dates = [row["date"] for row in result["data"]]
    assert dates == sorted(dates)


def test_get_eod_candle_slices_to_requested_range(respx_mock, chart_service):
    many_days = [
        {
            "symbol": "AAPL",
            "date": f"2024-01-{i:02d}",
            "open": 150.0,
            "high": 152.0,
            "low": 149.0,
            "close": 151.0,
            "volume": 1000000,
        }
        for i in range(10, 0, -1)
    ]
    respx_mock.get(FMP_EOD_FULL_URL).mock(
        return_value=httpx.Response(200, json=many_days)
    )

    result = chart_service.get_eod_candle("AAPL", "1w").model_dump()

    assert len(result["data"]) == 7
    assert result["data"][0]["date"] == "2024-01-04"
    assert result["data"][-1]["date"] == "2024-01-10"


def test_get_eod_candle_raises_404_on_empty_response(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_FULL_URL).mock(return_value=httpx.Response(200, json=[]))

    with pytest.raises(NotFoundError):
        chart_service.get_eod_candle("ZZZZZ")


def test_get_eod_candle_raises_502_on_upstream_error(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_FULL_URL).mock(
        return_value=httpx.Response(500, json={"error": "internal"})
    )

    with pytest.raises(UpstreamError):
        chart_service.get_eod_candle("AAPL")


def test_get_eod_candle_raises_503_on_network_error(respx_mock, chart_service):
    respx_mock.get(FMP_EOD_FULL_URL).mock(side_effect=httpx.ConnectError("unreachable"))

    with pytest.raises(UpstreamUnavailableError):
        chart_service.get_eod_candle("AAPL")


# --- get_intraday ---


def test_get_intraday_normalises_response(respx_mock, chart_service):
    respx_mock.get(STOCKDATA_INTRADAY_URL).mock(
        return_value=httpx.Response(200, json=MOCK_STOCKDATA_INTRADAY)
    )

    result = chart_service.get_intraday("aapl", "minute").model_dump()

    assert result["symbol"] == "AAPL"
    assert result["interval"] == "minute"
    assert len(result["data"]) == 2
    assert result["data"][0]["date"] == "2024-01-03T10:00:00"
    assert result["data"][0]["close"] == 188.0


def test_get_intraday_hour_interval_passed_through(respx_mock, chart_service):
    respx_mock.get(STOCKDATA_INTRADAY_URL).mock(
        return_value=httpx.Response(200, json=MOCK_STOCKDATA_INTRADAY)
    )

    result = chart_service.get_intraday("AAPL", "hour").model_dump()

    assert result["interval"] == "hour"


def test_get_intraday_uppercases_symbol(respx_mock, chart_service):
    respx_mock.get(STOCKDATA_INTRADAY_URL).mock(
        return_value=httpx.Response(200, json=MOCK_STOCKDATA_INTRADAY)
    )

    result = chart_service.get_intraday("aapl").model_dump()

    assert result["symbol"] == "AAPL"


def test_get_intraday_filters_to_requested_symbol(respx_mock, chart_service):
    mixed = {
        "data": [
            *MOCK_STOCKDATA_INTRADAY["data"],
            {
                "ticker": "MSFT",
                "date": "2024-01-03T10:00:00",
                "data": {
                    "open": 375.0,
                    "high": 376.0,
                    "low": 374.0,
                    "close": 375.5,
                    "volume": 500000,
                    "is_extended_hours": False,
                },
            },
        ]
    }
    respx_mock.get(STOCKDATA_INTRADAY_URL).mock(
        return_value=httpx.Response(200, json=mixed)
    )

    result = chart_service.get_intraday("AAPL").model_dump()

    assert all(row["close"] != 375.5 for row in result["data"])
    assert len(result["data"]) == 2


def test_get_intraday_raises_404_on_empty_response(respx_mock, chart_service):
    respx_mock.get(STOCKDATA_INTRADAY_URL).mock(
        return_value=httpx.Response(200, json={"data": []})
    )

    with pytest.raises(NotFoundError):
        chart_service.get_intraday("ZZZZZ")


def test_get_intraday_raises_502_on_upstream_error(respx_mock, chart_service):
    respx_mock.get(STOCKDATA_INTRADAY_URL).mock(
        return_value=httpx.Response(401, json={"error": "unauthorized"})
    )

    with pytest.raises(UpstreamError):
        chart_service.get_intraday("AAPL")


def test_get_intraday_raises_503_on_network_error(respx_mock, chart_service):
    respx_mock.get(STOCKDATA_INTRADAY_URL).mock(
        side_effect=httpx.ConnectError("unreachable")
    )

    with pytest.raises(UpstreamUnavailableError):
        chart_service.get_intraday("AAPL")
