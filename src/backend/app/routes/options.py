from fastapi import APIRouter, Depends, Query, Request

from app.middleware.rate_limit import limiter
from app.models.options import OptionsChainResponse
from app.models.symbol import Symbol
from app.routes.dependencies import ServicesDep, get_current_user

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/options/{symbol}", response_model=OptionsChainResponse)
@limiter.limit("30/minute")
def get_options_chain(
    request: Request,
    symbol: Symbol,
    services: ServicesDep,
    strike_price: float | None = Query(None, gt=0),
) -> OptionsChainResponse:
    return services.options.get_options_chain(symbol, strike_price=strike_price)
