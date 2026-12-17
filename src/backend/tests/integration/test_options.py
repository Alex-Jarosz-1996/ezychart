from types import SimpleNamespace

from fastapi.testclient import TestClient
from urllib3 import HTTPSConnectionPool
from urllib3.exceptions import MaxRetryError, ResponseError

CALL = SimpleNamespace(ticker="O:AAPL260511C00235000", expiration_date="2026-05-11")
PUT = SimpleNamespace(ticker="O:AAPL260511P00235000", expiration_date="2026-05-11")
POOL = HTTPSConnectionPool("api.massive.com")


def _contracts_by_type(calls, puts):
    def list_options_contracts(*, contract_type, **_):
        return iter(calls if contract_type == "call" else puts)

    return list_options_contracts


def test_options_returns_200_with_correct_shape(
    client: TestClient, auth_headers, massive_client
):
    massive_client.list_options_contracts.side_effect = _contracts_by_type(
        [CALL], [PUT]
    )

    response = client.get("/api/options/AAPL", headers=auth_headers)

    assert response.status_code == 200
    body = response.json()
    assert body["symbol"] == "AAPL"
    assert body["calls"][0]["ticker"] == "O:AAPL260511C00235000"
    assert body["calls"][0]["expiration_date"] == "2026-05-11"
    assert body["puts"][0]["ticker"] == "O:AAPL260511P00235000"


def test_options_symbol_is_uppercased(client: TestClient, auth_headers, massive_client):
    massive_client.list_options_contracts.side_effect = _contracts_by_type(
        [CALL], [PUT]
    )

    client.get("/api/options/aapl", headers=auth_headers)

    for call in massive_client.list_options_contracts.call_args_list:
        assert call.kwargs["underlying_ticker"] == "AAPL"
        assert call.kwargs["strike_price"] is None


def test_options_returns_404_when_empty(
    client: TestClient, auth_headers, massive_client
):
    massive_client.list_options_contracts.side_effect = _contracts_by_type([], [])

    response = client.get("/api/options/ZZZZZ", headers=auth_headers)

    assert response.status_code == 404
    assert "No options found" in response.json()["detail"]


def test_options_returns_502_on_generic_error(
    client: TestClient, auth_headers, massive_client
):
    massive_client.list_options_contracts.side_effect = MaxRetryError(
        POOL,
        "/v3/reference/options/contracts",
        ResponseError("too many 500 error responses"),
    )

    response = client.get("/api/options/AAPL", headers=auth_headers)

    assert response.status_code == 502


def test_options_returns_429_on_rate_limit(
    client: TestClient, auth_headers, massive_client
):
    massive_client.list_options_contracts.side_effect = MaxRetryError(
        POOL,
        "/v3/reference/options/contracts",
        ResponseError("too many 429 error responses"),
    )

    response = client.get("/api/options/AAPL", headers=auth_headers)

    assert response.status_code == 429
    assert "rate limit" in response.json()["detail"].lower()


def test_options_returns_401_without_token(client: TestClient):
    response = client.get("/api/options/AAPL")

    assert response.status_code == 401


def test_options_rejects_invalid_symbol(client: TestClient, auth_headers):
    response = client.get("/api/options/AAPL123!", headers=auth_headers)

    assert response.status_code == 422


def test_options_passes_strike_price_to_service(
    client: TestClient, auth_headers, massive_client
):
    massive_client.list_options_contracts.side_effect = _contracts_by_type(
        [CALL], [PUT]
    )

    client.get("/api/options/AAPL?strike_price=270", headers=auth_headers)

    for call in massive_client.list_options_contracts.call_args_list:
        assert call.kwargs["underlying_ticker"] == "AAPL"
        assert call.kwargs["strike_price"] == 270.0
