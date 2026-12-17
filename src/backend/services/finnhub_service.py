import time

import finnhub

from core.settings import settings


class FinnhubRateLimitError(Exception):
    pass


_RATE_LIMIT_ATTEMPTS = 2
_RATE_LIMIT_BACKOFF_SECONDS = 1
# Finnhub reports market cap and enterprise value in millions of dollars.
_MILLION = 1_000_000

_client = finnhub.Client(api_key=settings.finnhub_api_key)


def _call_with_retry(fn):
    for _ in range(_RATE_LIMIT_ATTEMPTS):
        try:
            return fn()
        except Exception as e:
            if "429" not in str(e):
                raise
            time.sleep(_RATE_LIMIT_BACKOFF_SECONDS)

    raise FinnhubRateLimitError("Finnhub rate limit exceeded")


def get_quote(symbol: str) -> dict:
    return _call_with_retry(lambda: _client.quote(symbol=symbol.upper()))


def get_basic_financials(symbol: str) -> dict:
    return _call_with_retry(
        lambda: _client.company_basic_financials(symbol=symbol.upper(), metric="all")
    )


def get_financials_reported(symbol: str) -> dict:
    return _call_with_retry(
        lambda: _client.financials_reported(symbol=symbol.upper(), freq="annual")
    )


def build_metrics(symbol: str) -> dict:
    raw = get_basic_financials(symbol)
    metric = raw.get("metric", {})
    series_q = raw.get("series", {}).get("quarterly", {})

    def latest(key: str):
        entries = series_q.get(key)
        if entries:
            return {"value": entries[0].get("v"), "asOf": entries[0].get("period")}
        return None

    def in_dollars(key: str):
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


def build_reported(symbol: str) -> dict:
    raw = get_financials_reported(symbol)
    data = raw.get("data", [])
    report = data[0].get("report", {}) if data else {}
    return {
        "balanceSheet": report.get("bs", []),
        "incomeStatement": report.get("ic", []),
        "cashFlowStatement": report.get("cf", []),
    }
