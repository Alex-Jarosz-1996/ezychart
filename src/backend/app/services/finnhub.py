import time
from collections.abc import Callable
from typing import Any, Protocol

import requests
from finnhub.exceptions import FinnhubAPIException, FinnhubRequestException

from app.models.financials import FinancialsResponse
from app.models.quote import QuoteResponse
from app.services.errors import NotFoundError, RateLimitedError, UpstreamError

_RATE_LIMIT_ATTEMPTS = 2
_RATE_LIMIT_BACKOFF_SECONDS = 1
_TOO_MANY_REQUESTS = 429
# Finnhub reports market cap and enterprise value in millions of dollars.
_MILLION = 1_000_000
_RATE_LIMIT_MESSAGE = "Finnhub rate limit exceeded, please try again shortly"
_VENDOR_ERRORS = (
    FinnhubAPIException,
    FinnhubRequestException,
    requests.RequestException,
)

type Json = dict[str, Any]


class FinnhubClient(Protocol):
    def quote(self, symbol: str) -> Json: ...
    def company_basic_financials(self, symbol: str, metric: str) -> Json: ...
    def financials_reported(self, symbol: str, freq: str) -> Json: ...


def _call_with_retry(fn: Callable[[], Json]) -> Json:
    for _ in range(_RATE_LIMIT_ATTEMPTS):
        try:
            return fn()
        except FinnhubAPIException as err:
            if err.status_code != _TOO_MANY_REQUESTS:
                raise
            time.sleep(_RATE_LIMIT_BACKOFF_SECONDS)

    raise RateLimitedError(_RATE_LIMIT_MESSAGE)


def _fetch(fn: Callable[[], Json], failure_message: str) -> Json:
    try:
        return fn()
    except _VENDOR_ERRORS as err:
        raise UpstreamError(failure_message) from err


class FinnhubService:
    def __init__(self, client: FinnhubClient) -> None:
        self._client = client

    def get_quote(self, symbol: str) -> Json:
        return _call_with_retry(lambda: self._client.quote(symbol=symbol.upper()))

    def get_basic_financials(self, symbol: str) -> Json:
        return _call_with_retry(
            lambda: self._client.company_basic_financials(
                symbol=symbol.upper(), metric="all"
            )
        )

    def get_financials_reported(self, symbol: str) -> Json:
        return _call_with_retry(
            lambda: self._client.financials_reported(
                symbol=symbol.upper(), freq="annual"
            )
        )

    def quote(self, symbol: str) -> QuoteResponse:
        symbol = symbol.upper()
        data = _fetch(lambda: self.get_quote(symbol), "Failed to fetch quote data")
        if not data or data.get("c") == 0:
            raise NotFoundError(f"No data found for symbol '{symbol}'")
        return QuoteResponse(
            symbol=symbol,
            current=data.get("c"),
            high=data.get("h"),
            low=data.get("l"),
            open=data.get("o"),
            prev_close=data.get("pc"),
        )

    def financials(self, symbol: str) -> FinancialsResponse:
        symbol = symbol.upper()
        failure = "Failed to fetch financial data"
        metrics = _fetch(lambda: self.build_metrics(symbol), failure)
        reported = _fetch(lambda: self.build_reported(symbol), failure)
        if not any(
            any(v is not None for v in group.values()) for group in metrics.values()
        ):
            raise NotFoundError(f"No financial data found for symbol '{symbol}'")
        return FinancialsResponse(symbol=symbol, metrics=metrics, reported=reported)

    def build_metrics(self, symbol: str) -> Json:
        raw = self.get_basic_financials(symbol)
        metric = raw.get("metric", {})
        series_q = raw.get("series", {}).get("quarterly", {})

        def latest(key: str) -> Json | None:
            entries = series_q.get(key)
            if entries:
                return {"value": entries[0].get("v"), "asOf": entries[0].get("period")}
            return None

        def in_dollars(key: str) -> float | None:
            millions = metric.get(key)
            return None if millions is None else millions * _MILLION

        return {
            "valuation": {
                "52WeekHigh": metric.get("52WeekHigh"),
                "52WeekLow": metric.get("52WeekLow"),
                "marketCap": in_dollars("marketCapitalization"),
                "dividendYieldTTM": metric.get("currentDividendYieldTTM"),
                "dividendPerShareTTM": metric.get("dividendPerShareTTM"),
                "epsGrowthTTMYoy": metric.get("epsGrowthTTMYoy"),
                "peTTM": latest("peTTM"),
                "psTTM": latest("psTTM"),
                "pb": latest("pb"),
                "eps": latest("eps"),
            },
            "returns": {
                "roaTTM": latest("roaTTM"),
                "roeTTM": latest("roeTTM"),
                "roicTTM": latest("roicTTM"),
                "rotcTTM": latest("rotcTTM"),
            },
            "margins": {
                "grossMarginTTM": metric.get("grossMarginTTM"),
                "netProfitMarginTTM": metric.get("netProfitMarginTTM"),
                "operatingMarginTTM": metric.get("operatingMarginTTM"),
                "pretaxMarginTTM": metric.get("pretaxMarginTTM"),
            },
            "ratios": {
                "currentRatio": latest("currentRatio"),
                "quickRatio": latest("quickRatio"),
            },
            "debt": {
                "totalDebtToEquity": latest("totalDebtToEquity"),
                "totalDebtToTotalAsset": latest("totalDebtToTotalAsset"),
                "totalDebtToTotalCapital": latest("totalDebtToTotalCapital"),
            },
            "equity": {
                "bookValue": latest("bookValue"),
                "ebitPerShare": latest("ebitPerShare"),
                "ebitdPerShareTTM": metric.get("ebitdPerShareTTM"),
                "bookValuePerShareAnnual": metric.get("bookValuePerShareAnnual"),
                "cashPerShareAnnual": metric.get("cashPerSharePerShareAnnual"),
            },
            "ev": {
                "enterpriseValue": in_dollars("enterpriseValue"),
                "evEbitdaTTM": latest("evEbitdaTTM"),
                "evRevenueTTM": latest("evRevenueTTM"),
                "evFreeCashFlowTTM": metric.get("currentEv/freeCashFlowTTM"),
            },
            "cashFlow": {
                "cashFlowPerShareAnnual": metric.get("cashFlowPerShareAnnual"),
                "fcfPerShareTTM": latest("fcfPerShareTTM"),
                "pfcfTTM": latest("pfcfTTM"),
                "pcfShareTTM": metric.get("pcfShareTTM"),
                "pfcfShareTTM": metric.get("pfcfShareTTM"),
            },
        }

    def build_reported(self, symbol: str) -> Json:
        raw = self.get_financials_reported(symbol)
        data = raw.get("data", [])
        report = data[0].get("report", {}) if data else {}
        return {
            "balanceSheet": report.get("bs", []),
            "incomeStatement": report.get("ic", []),
            "cashFlowStatement": report.get("cf", []),
        }
