import httpx
from fastapi import HTTPException

from core.settings import settings

_FMP_API_KEY = settings.fmp_api_key
_STOCKDATA_API_KEY = settings.stockdata_api_key

_FMP_EOD_URL = "https://financialmodelingprep.com/stable/historical-price-eod/light"
_FMP_EOD_FULL_URL = "https://financialmodelingprep.com/stable/historical-price-eod/full"
_STOCKDATA_INTRADAY_URL = "https://api.stockdata.org/v1/data/intraday"
_REQUEST_TIMEOUT_SECONDS = 10

DEFAULT_RANGE = "1y"
RANGE_TO_DAYS = {
    "1w": 7,
    "1m": 30,
    "3m": 90,
    "6m": 180,
    "1y": 365,
    "2y": 730,
    "max": None,
}
_OHLCV_FIELDS = ("open", "high", "low", "close")


def _get_json(url: str, params: dict, provider: str):
    try:
        resp = httpx.get(url, params=params, timeout=_REQUEST_TIMEOUT_SECONDS)
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=503, detail=f"{provider} API unreachable"
        ) from exc

    if resp.status_code != 200:
        raise HTTPException(
            status_code=502, detail=f"{provider} API returned {resp.status_code}"
        )
    return resp.json()


def _ohlcv(date: str, bar: dict) -> dict:
    return {
        "date": date,
        **{field: float(bar.get(field, 0)) for field in _OHLCV_FIELDS},
        "volume": int(bar.get("volume", 0)),
    }


def _fetch_fmp_eod(url: str, symbol: str) -> list[dict]:
    payload = _get_json(url, {"symbol": symbol, "apikey": _FMP_API_KEY}, "FMP")
    if not isinstance(payload, list) or len(payload) == 0:
        raise HTTPException(
            status_code=404, detail=f"No EOD data for symbol '{symbol}'"
        )
    return [row for row in payload if "date" in row]


def _oldest_first_within_range(newest_first: list[dict], rng: str) -> list[dict]:
    days = RANGE_TO_DAYS.get(rng, RANGE_TO_DAYS[DEFAULT_RANGE])
    return sorted(newest_first[:days], key=lambda r: r["date"])


def get_eod(symbol: str, rng: str = DEFAULT_RANGE) -> dict:
    """Fetch EOD data from FMP and return the most recent N trading days."""
    symbol = symbol.upper()
    rows = _fetch_fmp_eod(_FMP_EOD_URL, symbol)
    data = [
        {
            "date": row["date"],
            "price": float(row.get("price", 0)),
            "volume": int(row.get("volume", 0)),
        }
        for row in rows
    ]
    return {
        "symbol": symbol,
        "range": rng,
        "data": _oldest_first_within_range(data, rng),
    }


def get_eod_candle(symbol: str, rng: str = DEFAULT_RANGE) -> dict:
    """Fetch full OHLCV EOD data from FMP for candlestick charting."""
    symbol = symbol.upper()
    data = [
        _ohlcv(row["date"], row) for row in _fetch_fmp_eod(_FMP_EOD_FULL_URL, symbol)
    ]
    return {
        "symbol": symbol,
        "range": rng,
        "data": _oldest_first_within_range(data, rng),
    }


def get_intraday(symbol: str, interval: str = "minute") -> dict:
    """Fetch intraday OHLCV data from StockData and normalise to a flat list."""
    symbol = symbol.upper()
    params = {
        "symbols": symbol,
        "api_token": _STOCKDATA_API_KEY,
        "interval": interval,
    }
    # StockData returns {"data": [{"ticker": ..., "date": ..., "data": {...}}]}
    rows = _get_json(_STOCKDATA_INTRADAY_URL, params, "StockData").get("data", [])
    if not rows:
        raise HTTPException(
            status_code=404, detail=f"No intraday data for symbol '{symbol}'"
        )

    data = [
        _ohlcv(row["date"], row["data"])
        for row in rows
        if row.get("ticker", "").upper() == symbol and "date" in row and "data" in row
    ]
    data.sort(key=lambda r: r["date"])
    return {"symbol": symbol, "interval": interval, "data": data}
