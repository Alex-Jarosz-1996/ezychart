import os
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any

# Must be set before the app is imported: settings are read at import.
os.environ.setdefault("FINNHUB_API_KEY", "test_key")
# Length matters: Settings enforces a floor on both of these, so the test
# values have to be realistic rather than token strings.
os.environ.setdefault("JWT_SECRET", "test_jwt_secret_" + "0" * 48)
os.environ.setdefault("APP_PASSWORD", "test_password")
os.environ.setdefault("FMP_API_KEY", "test_fmp_key")
os.environ.setdefault("STOCKDATA_API_KEY", "test_stockdata_key")
os.environ.setdefault("MASSIVE_API_KEY", "test_massive_key")

import secrets

import fakeredis
import httpx
import jwt
import pytest
import requests
from fastapi.testclient import TestClient
from finnhub.exceptions import FinnhubAPIException

from app.config import Settings, get_settings
from app.main import create_app
from app.middleware.rate_limit import limiter
from app.services.ai import AiService
from app.services.auth import AuthService
from app.services.charts import ChartService
from app.services.container import Services
from app.services.finnhub import FinnhubService
from app.services.options import OptionsService

TEST_MODEL = "test/model"

# The session contract every service shares. Written out rather than imported
# so these tests pin it: the gateway and backtest service rely on the same names.
SESSION_COOKIE = "__Host-ezychart_session"
CSRF_HEADER = "X-CSRF-Token"
TOKEN_ISSUER = "ezychart-backend"
TOKEN_AUDIENCE = "ezychart"
# Secure cookies are only stored and sent over https.
BASE_URL = "https://testserver"


def make_session_token(**overrides: Any) -> tuple[str, str]:
    """A session token valid for an hour and its CSRF token; overrides replace
    or, when None, remove a claim."""
    csrf = secrets.token_urlsafe(32)
    now = datetime.now(UTC)
    claims: dict[str, Any] = {
        "iss": TOKEN_ISSUER,
        "aud": TOKEN_AUDIENCE,
        "iat": now,
        "exp": now + timedelta(hours=1),
        "csrf": csrf,
    }
    claims.update(overrides)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, get_settings().jwt_secret, algorithm="HS256"), csrf


def session_headers(token: str, csrf: str | None = None) -> dict[str, str]:
    headers = {"Cookie": f"{SESSION_COOKIE}={token}"}
    if csrf is not None:
        headers[CSRF_HEADER] = csrf
    return headers


class FakeTools:
    """Stands in for FMP's MCP server, recording every call."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.result = "tool result"

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> str:
        self.calls.append((name, arguments))
        return self.result


class FakeModels:
    """Stands in for the OpenRouter model catalog with a fixed list."""

    def __init__(self, models: list[str]) -> None:
        self.models = models

    async def candidates(self) -> list[str]:
        return self.models


def finnhub_error(status_code: int) -> FinnhubAPIException:
    response = requests.Response()
    response.status_code = status_code
    response._content = b'{"error": "provider error"}'
    return FinnhubAPIException(response)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def finnhub_client(mocker):
    return mocker.Mock(
        spec=["quote", "company_basic_financials", "financials_reported"]
    )


@pytest.fixture
def massive_client(mocker):
    return mocker.Mock(spec=["list_options_contracts"])


@pytest.fixture
def fake_tools() -> FakeTools:
    return FakeTools()


@pytest.fixture
def redis_server() -> fakeredis.FakeServer:
    return fakeredis.FakeServer()


@pytest.fixture(autouse=True)
def reset_rate_limits() -> None:
    # The limiter's in-memory counters are process-wide; without this, logins
    # in one test count against the next.
    limiter.reset()


@pytest.fixture
def client(
    finnhub_client, massive_client, fake_tools, redis_server
) -> Iterator[TestClient]:
    @asynccontextmanager
    async def services(settings: Settings) -> AsyncIterator[Services]:
        redis = fakeredis.FakeAsyncRedis(server=redis_server, decode_responses=True)
        with httpx.Client() as chart_http:
            async with httpx.AsyncClient() as openrouter_http:
                yield Services(
                    auth=AuthService(settings.app_password, settings.jwt_secret, redis),
                    finnhub=FinnhubService(finnhub_client),
                    charts=ChartService(
                        chart_http, settings.fmp_api_key, settings.stockdata_api_key
                    ),
                    options=OptionsService(massive_client),
                    ai=AiService(openrouter_http, FakeModels([TEST_MODEL]), fake_tools),
                )

    with TestClient(create_app(services), base_url=BASE_URL) as test_client:
        yield test_client


@pytest.fixture
def auth_headers() -> dict[str, str]:
    """A valid session cookie and its CSRF header, for any method."""
    return session_headers(*make_session_token())


# --- Shared mock payloads ---

MOCK_QUOTE = {"c": 189.50, "h": 191.00, "l": 187.30, "o": 188.00, "pc": 187.50}

MOCK_BASIC_FINANCIALS = {
    "metric": {
        "52WeekHigh": 199.62,
        "52WeekLow": 164.08,
        "marketCapitalization": 2950000.0,
        "currentDividendYieldTTM": 0.55,
        "dividendPerShareTTM": 0.96,
        "epsGrowthTTMYoy": 12.3,
        "grossMarginTTM": 45.96,
        "netProfitMarginTTM": 26.44,
        "operatingMarginTTM": 31.51,
        "pretaxMarginTTM": 31.7,
        "enterpriseValue": 2900000.0,
        "currentEv/freeCashFlowTTM": 28.1,
        "ebitdPerShareTTM": 8.5,
        "bookValuePerShareAnnual": 4.8,
        "cashPerSharePerShareAnnual": 3.1,
        "cashFlowPerShareAnnual": 7.2,
        "pcfShareTTM": 24.1,
        "pfcfShareTTM": 26.3,
    },
    "series": {
        "quarterly": {
            "peTTM": [{"v": 28.4, "period": "2024-09-28"}],
            "psTTM": [{"v": 7.1, "period": "2024-09-28"}],
            "pb": [{"v": 45.2, "period": "2024-09-28"}],
            "eps": [{"v": 6.57, "period": "2024-09-28"}],
            "roaTTM": [{"v": 0.28, "period": "2024-09-28"}],
            "roeTTM": [{"v": 1.47, "period": "2024-09-28"}],
            "roicTTM": [{"v": 0.55, "period": "2024-09-28"}],
            "rotcTTM": [{"v": 0.61, "period": "2024-09-28"}],
            "currentRatio": [{"v": 0.99, "period": "2024-09-28"}],
            "quickRatio": [{"v": 0.95, "period": "2024-09-28"}],
            "totalDebtToEquity": [{"v": 1.8, "period": "2024-09-28"}],
            "totalDebtToTotalAsset": [{"v": 0.32, "period": "2024-09-28"}],
            "totalDebtToTotalCapital": [{"v": 0.64, "period": "2024-09-28"}],
            "bookValue": [{"v": 3.95, "period": "2024-09-28"}],
            "ebitPerShare": [{"v": 7.1, "period": "2024-09-28"}],
            "evEbitdaTTM": [{"v": 22.3, "period": "2024-09-28"}],
            "evRevenueTTM": [{"v": 7.8, "period": "2024-09-28"}],
            "fcfPerShareTTM": [{"v": 6.4, "period": "2024-09-28"}],
            "pfcfTTM": [{"v": 25.1, "period": "2024-09-28"}],
        }
    },
}

MOCK_FINANCIALS_REPORTED = {
    "data": [
        {
            "report": {
                "bs": [
                    {
                        "label": "Total Assets",
                        "concept": "Assets",
                        "value": 364980000000,
                    }
                ],
                "ic": [
                    {
                        "label": "Gross Profit",
                        "concept": "GrossProfit",
                        "value": 180683000000,
                    }
                ],
                "cf": [
                    {
                        "label": "Net Income",
                        "concept": "NetIncomeLoss",
                        "value": 93736000000,
                    }
                ],
            }
        }
    ]
}

MOCK_FMP_EOD = [
    {"symbol": "AAPL", "date": "2024-01-03", "price": 189.0, "volume": 48000000},
    {"symbol": "AAPL", "date": "2024-01-02", "price": 187.0, "volume": 50000000},
]

MOCK_FMP_EOD_FULL = [
    {
        "symbol": "AAPL",
        "date": "2024-01-03",
        "open": 187.15,
        "high": 188.44,
        "low": 183.39,
        "close": 185.92,
        "volume": 72233800,
    },
    {
        "symbol": "AAPL",
        "date": "2024-01-02",
        "open": 185.52,
        "high": 186.74,
        "low": 183.43,
        "close": 185.64,
        "volume": 46278600,
    },
]

MOCK_INTRADAY_NORMALISED = [
    {
        "date": "2024-01-03T10:00:00",
        "open": 187.0,
        "high": 188.5,
        "low": 186.5,
        "close": 188.0,
        "volume": 1200000,
    },
    {
        "date": "2024-01-03T10:05:00",
        "open": 188.0,
        "high": 189.0,
        "low": 187.5,
        "close": 188.5,
        "volume": 900000,
    },
]

MOCK_STOCKDATA_INTRADAY = {
    "data": [
        {
            "ticker": "AAPL",
            "date": "2024-01-03T10:00:00",
            "data": {
                "open": 187.0,
                "high": 188.5,
                "low": 186.5,
                "close": 188.0,
                "volume": 1200000,
                "is_extended_hours": False,
            },
        },
        {
            "ticker": "AAPL",
            "date": "2024-01-03T10:05:00",
            "data": {
                "open": 188.0,
                "high": 189.0,
                "low": 187.5,
                "close": 188.5,
                "volume": 900000,
                "is_extended_hours": False,
            },
        },
    ]
}
