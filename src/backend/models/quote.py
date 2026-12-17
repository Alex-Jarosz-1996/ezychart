from pydantic import BaseModel


class QuoteResponse(BaseModel):
    symbol: str
    current: float | None
    high: float | None
    low: float | None
    open: float | None
    prev_close: float | None
