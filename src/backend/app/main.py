from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, AsyncExitStack, asynccontextmanager

import finnhub
import httpx
import redis.asyncio as aioredis
from fastapi import FastAPI
from massive import RESTClient

from app.config import Settings, get_settings
from app.middleware.cors import register_cors
from app.middleware.errors import register_error_handlers
from app.middleware.rate_limit import register_rate_limiting
from app.middleware.request_context import register_request_context
from app.routes import ai, auth, chart, financials, health, log, options, quote
from app.services import ai as ai_service
from app.services import charts
from app.services.ai import AiService
from app.services.auth import AuthService
from app.services.charts import ChartService
from app.services.container import Services
from app.services.finnhub import FinnhubService
from app.services.fmp_tools import FmpTools
from app.services.model_catalog import FreeModelCatalog
from app.services.options import OptionsService
from app.utils.logging import configure_logging

_LOCAL_REDIS_URL = "redis://localhost:6379"
_ROUTERS = (
    auth.router,
    quote.router,
    financials.router,
    chart.router,
    options.router,
    ai.router,
    log.router,
    health.router,
)

type ServicesFactory = Callable[[Settings], AbstractAsyncContextManager[Services]]


@asynccontextmanager
async def build_services(settings: Settings) -> AsyncIterator[Services]:
    """Create every client once and close them all when the app stops."""
    async with AsyncExitStack() as stack:
        chart_http = stack.enter_context(
            httpx.Client(timeout=charts.REQUEST_TIMEOUT_SECONDS)
        )
        openrouter_http = await stack.enter_async_context(
            httpx.AsyncClient(
                timeout=ai_service.REQUEST_TIMEOUT_SECONDS,
                headers={"Authorization": f"Bearer {settings.openrouter_api_key}"},
            )
        )
        cache = aioredis.from_url(
            settings.redis_url or _LOCAL_REDIS_URL, decode_responses=True
        )
        stack.push_async_callback(cache.aclose)
        fmp_tools = FmpTools(cache, settings.fmp_api_key)
        stack.push_async_callback(fmp_tools.aclose)
        finnhub_client = stack.enter_context(
            finnhub.Client(api_key=settings.finnhub_api_key)
        )

        yield Services(
            auth=AuthService(settings.app_password, settings.jwt_secret, cache),
            finnhub=FinnhubService(finnhub_client),
            charts=ChartService(
                chart_http, settings.fmp_api_key, settings.stockdata_api_key
            ),
            options=OptionsService(RESTClient(settings.massive_api_key)),
            ai=AiService(
                openrouter_http,
                FreeModelCatalog(openrouter_http, settings.openrouter_model),
                fmp_tools,
            ),
        )


def create_app(services_factory: ServicesFactory = build_services) -> FastAPI:
    settings = get_settings()
    configure_logging()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with services_factory(settings) as services:
            app.state.services = services
            yield

    docs = settings.enable_docs
    app = FastAPI(
        title="EzyChart API",
        lifespan=lifespan,
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
    )
    register_request_context(app)
    register_rate_limiting(app)
    register_error_handlers(app)
    register_cors(app, settings.cors_origin_list)
    for router in _ROUTERS:
        app.include_router(router)
    return app
