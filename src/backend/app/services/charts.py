from datetime import date, timedelta
from typing import Any

import httpx

from app.models.chart import (
    CandleResponse,
    ChartRange,
    EODPoint,
    EODResponse,
    Interval,
    IntradayResponse,
    OHLCVPoint,
)
from app.services.errors import NotFoundError, UpstreamError, UpstreamUnavailableError

FMP_EOD_URL = "https://financialmodelingprep.com/stable/historical-price-eod/light"
FMP_EOD_FULL_URL = "https://financialmodelingprep.com/stable/historical-price-eod/full"
STOCKDATA_INTRADAY_URL = "https://api.stockdata.org/v1/data/intraday"
REQUEST_TIMEOUT_SECONDS = 10

_HTTP_OK = 200
_RANGE_TO_DAYS: dict[ChartRange, int | None] = {
    ChartRange.WEEK: 7,
    ChartRange.MONTH: 30,
    ChartRange.QUARTER: 90,
    ChartRange.HALF_YEAR: 180,
    ChartRange.YEAR: 365,
    ChartRange.TWO_YEARS: 730,
    ChartRange.MAX: None,
}
_OHLC_FIELDS = ("open", "high", "low", "close")

type Row = dict[str, Any]


def _ohlcv(date: str, bar: Row) -> OHLCVPoint:
    return OHLCVPoint(
        date=date,
        **{field: float(bar.get(field, 0)) for field in _OHLC_FIELDS},
        volume=int(bar.get("volume", 0)),
    )


def _oldest_first_within_range[P: (EODPoint, OHLCVPoint)](
    points: list[P], rng: ChartRange
) -> list[P]:
    """Points within the range's calendar days, counted back from the newest point
    rather than today, so weekends and holidays don't shorten the window."""
    oldest_first = sorted(points, key=lambda point: point.date)
    days = _RANGE_TO_DAYS[rng]
    if days is None or not oldest_first:
        return oldest_first
    cutoff = date.fromisoformat(oldest_first[-1].date) - timedelta(days=days)
    return [p for p in oldest_first if date.fromisoformat(p.date) > cutoff]


class ChartService:
    """Price history from FMP (end of day) and StockData (intraday)."""

    def __init__(
        self, http: httpx.Client, fmp_api_key: str, stockdata_api_key: str
    ) -> None:
        self._http = http
        self._fmp_api_key = fmp_api_key
        self._stockdata_api_key = stockdata_api_key

    def get_eod(self, symbol: str, rng: ChartRange = ChartRange.YEAR) -> EODResponse:
        symbol = symbol.upper()
        data = [
            EODPoint(
                date=row["date"],
                price=float(row.get("price", 0)),
                volume=int(row.get("volume", 0)),
            )
            for row in self._fetch_fmp_eod(FMP_EOD_URL, symbol)
        ]
        return EODResponse(
            symbol=symbol, range=rng, data=_oldest_first_within_range(data, rng)
        )

    def get_eod_candle(
        self, symbol: str, rng: ChartRange = ChartRange.YEAR
    ) -> CandleResponse:
        symbol = symbol.upper()
        data = [
            _ohlcv(row["date"], row)
            for row in self._fetch_fmp_eod(FMP_EOD_FULL_URL, symbol)
        ]
        return CandleResponse(
            symbol=symbol, range=rng, data=_oldest_first_within_range(data, rng)
        )

    def get_intraday(
        self, symbol: str, interval: Interval = Interval.MINUTE
    ) -> IntradayResponse:
        symbol = symbol.upper()
        params = {
            "symbols": symbol,
            "api_token": self._stockdata_api_key,
            "interval": interval,
        }
        # StockData returns {"data": [{"ticker": ..., "date": ..., "data": {...}}]}
        payload = self._get_json(STOCKDATA_INTRADAY_URL, params, "StockData")
        rows: list[Row] = payload.get("data", [])
        if not rows:
            raise NotFoundError(f"No intraday data for symbol '{symbol}'")

        data = sorted(
            (
                _ohlcv(row["date"], row["data"])
                for row in rows
                if row.get("ticker", "").upper() == symbol
                and "date" in row
                and "data" in row
            ),
            key=lambda point: point.date,
        )
        return IntradayResponse(symbol=symbol, interval=interval, data=data)

    def _fetch_fmp_eod(self, url: str, symbol: str) -> list[Row]:
        payload = self._get_json(
            url, {"symbol": symbol, "apikey": self._fmp_api_key}, "FMP"
        )
        if not isinstance(payload, list) or len(payload) == 0:
            raise NotFoundError(f"No EOD data for symbol '{symbol}'")
        return [row for row in payload if "date" in row]

    def _get_json(self, url: str, params: dict[str, str], provider: str) -> Any:
        try:
            resp = self._http.get(url, params=params)
        except httpx.RequestError as err:
            raise UpstreamUnavailableError(f"{provider} API unreachable") from err

        if resp.status_code != _HTTP_OK:
            raise UpstreamError(f"{provider} API returned {resp.status_code}")
        return resp.json()
