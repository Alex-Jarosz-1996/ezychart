from fastapi import APIRouter, Depends, Query, Request

from app.middleware.rate_limit import limiter
from app.models.chart import (
    CandleResponse,
    ChartRange,
    EODResponse,
    Interval,
    IntradayResponse,
)
from app.models.symbol import Symbol
from app.routes.dependencies import ServicesDep, get_current_user

router = APIRouter(prefix="/api/chart", dependencies=[Depends(get_current_user)])

# Unrecognised ranges and intervals fall back to the default rather than 422,
# which is what the frontend has always relied on.


@router.get("/eod/{symbol}", response_model=EODResponse)
@limiter.limit("30/minute")
def get_eod_chart(
    request: Request,
    symbol: Symbol,
    services: ServicesDep,
    rng: str = Query(default=ChartRange.YEAR),
) -> EODResponse:
    return services.charts.get_eod(symbol, ChartRange.parse(rng))


@router.get("/eod-candle/{symbol}", response_model=CandleResponse)
@limiter.limit("30/minute")
def get_eod_candle_chart(
    request: Request,
    symbol: Symbol,
    services: ServicesDep,
    rng: str = Query(default=ChartRange.YEAR),
) -> CandleResponse:
    return services.charts.get_eod_candle(symbol, ChartRange.parse(rng))


@router.get("/intraday/{symbol}", response_model=IntradayResponse)
@limiter.limit("30/minute")
def get_intraday_chart(
    request: Request,
    symbol: Symbol,
    services: ServicesDep,
    interval: str = Query(default=Interval.MINUTE),
) -> IntradayResponse:
    return services.charts.get_intraday(symbol, Interval.parse(interval))
