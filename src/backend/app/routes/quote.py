from fastapi import APIRouter, Depends, Request

from app.middleware.rate_limit import limiter
from app.models.quote import QuoteResponse
from app.models.symbol import Symbol
from app.routes.dependencies import ServicesDep, get_current_user

router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])


@router.get("/quote/{symbol}", response_model=QuoteResponse)
@limiter.limit("30/minute")
def get_quote(request: Request, symbol: Symbol, services: ServicesDep) -> QuoteResponse:
    return services.finnhub.quote(symbol)
