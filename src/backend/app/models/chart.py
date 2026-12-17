from enum import StrEnum
from typing import Self

from pydantic import BaseModel


class ChartRange(StrEnum):
    WEEK = "1w"
    MONTH = "1m"
    QUARTER = "3m"
    HALF_YEAR = "6m"
    YEAR = "1y"
    TWO_YEARS = "2y"
    MAX = "max"

    @classmethod
    def parse(cls, value: str) -> Self:
        """The matching range, or one year for anything unrecognised."""
        try:
            return cls(value)
        except ValueError:
            return cls(cls.YEAR)


class Interval(StrEnum):
    MINUTE = "minute"
    HOUR = "hour"

    @classmethod
    def parse(cls, value: str) -> Self:
        """The matching interval, or minutes for anything unrecognised."""
        try:
            return cls(value)
        except ValueError:
            return cls(cls.MINUTE)


class EODPoint(BaseModel):
    date: str
    price: float
    volume: int


class OHLCVPoint(BaseModel):
    date: str
    open: float
    high: float
    low: float
    close: float
    volume: int


class EODResponse(BaseModel):
    symbol: str
    range: ChartRange
    data: list[EODPoint]


class IntradayResponse(BaseModel):
    symbol: str
    interval: Interval
    data: list[OHLCVPoint]


class CandleResponse(BaseModel):
    symbol: str
    range: ChartRange
    data: list[OHLCVPoint]
