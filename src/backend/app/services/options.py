import itertools
from collections.abc import Iterator
from enum import StrEnum
from typing import Protocol

from massive.exceptions import BadResponse
from urllib3.exceptions import HTTPError, MaxRetryError, ResponseError

from app.models.options import OptionsChainResponse, OptionsContract
from app.services.errors import NotFoundError, RateLimitedError, UpstreamError

_LIMIT = 50
_TOO_MANY_REQUESTS = "429"


class ContractType(StrEnum):
    CALL = "call"
    PUT = "put"


class MassiveContract(Protocol):
    ticker: str
    expiration_date: str


class MassiveClient(Protocol):
    def list_options_contracts(
        self,
        *,
        underlying_ticker: str,
        contract_type: str,
        expired: bool,
        limit: int,
        strike_price: float | None,
    ) -> Iterator[MassiveContract]: ...


def _is_rate_limit(err: MaxRetryError) -> bool:
    # The client retries 429s itself and gives up with a MaxRetryError whose
    # reason names the status; it exposes no status code to check instead.
    return isinstance(err.reason, ResponseError) and _TOO_MANY_REQUESTS in str(
        err.reason
    )


class OptionsService:
    def __init__(self, client: MassiveClient) -> None:
        self._client = client

    def get_options_chain(
        self, symbol: str, strike_price: float | None = None
    ) -> OptionsChainResponse:
        symbol = symbol.upper()
        chain = OptionsChainResponse(
            symbol=symbol,
            calls=self._fetch(symbol, ContractType.CALL, strike_price),
            puts=self._fetch(symbol, ContractType.PUT, strike_price),
        )
        if not chain.calls and not chain.puts:
            raise NotFoundError(f"No options found for '{symbol}'")
        return chain

    def _fetch(
        self, symbol: str, contract_type: ContractType, strike_price: float | None
    ) -> list[OptionsContract]:
        try:
            contracts = list(
                itertools.islice(
                    self._client.list_options_contracts(
                        underlying_ticker=symbol,
                        contract_type=contract_type,
                        expired=False,
                        limit=_LIMIT,
                        strike_price=strike_price,
                    ),
                    _LIMIT,
                )
            )
        except MaxRetryError as err:
            if _is_rate_limit(err):
                raise RateLimitedError(
                    "Rate limit exceeded, please try again shortly"
                ) from err
            raise UpstreamError("Failed to fetch options data") from err
        except (BadResponse, HTTPError) as err:
            raise UpstreamError("Failed to fetch options data") from err
        return [
            OptionsContract(ticker=c.ticker, expiration_date=c.expiration_date)
            for c in contracts
        ]
