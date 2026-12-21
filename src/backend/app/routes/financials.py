from fastapi import APIRouter, Depends, Request

from app.middleware.rate_limit import limiter
from app.models.financials import FinancialsResponse
from app.models.symbol import Symbol
from app.routes.dependencies import ServicesDep, get_current_user

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/financials/{symbol}", response_model=FinancialsResponse)
@limiter.limit("30/minute")
def get_financials(
    request: Request, symbol: Symbol, services: ServicesDep
) -> FinancialsResponse:
    return services.finnhub.financials(symbol)
