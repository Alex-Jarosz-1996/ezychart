from fastapi import APIRouter, Depends, Query, Request

from core.dependencies import get_current_user
from core.limiter import limiter
from core.params import Symbol
from models.chart import CandleResponse, EODResponse, IntradayResponse
from services import chart_service

router = APIRouter(prefix="/api/chart", dependencies=[Depends(get_current_user)])

_DEFAULT_INTERVAL = "minute"
_VALID_INTERVALS = {_DEFAULT_INTERVAL, "hour"}


def _valid_range(rng: str) -> str:
    return rng if rng in chart_service.RANGE_TO_DAYS else chart_service.DEFAULT_RANGE


@router.get("/eod/{symbol}", response_model=EODResponse)
@limiter.limit("30/minute")
def get_eod_chart(
    request: Request,
    symbol: Symbol,
    rng: str = Query(default=chart_service.DEFAULT_RANGE),
):
    return EODResponse(**chart_service.get_eod(symbol, _valid_range(rng)))


@router.get("/eod-candle/{symbol}", response_model=CandleResponse)
@limiter.limit("30/minute")
def get_eod_candle_chart(
    request: Request,
    symbol: Symbol,
    rng: str = Query(default=chart_service.DEFAULT_RANGE),
):
    return CandleResponse(**chart_service.get_eod_candle(symbol, _valid_range(rng)))


@router.get("/intraday/{symbol}", response_model=IntradayResponse)
@limiter.limit("30/minute")
def get_intraday_chart(
    request: Request, symbol: Symbol, interval: str = Query(default=_DEFAULT_INTERVAL)
):
    if interval not in _VALID_INTERVALS:
        interval = _DEFAULT_INTERVAL
    return IntradayResponse(**chart_service.get_intraday(symbol, interval))
