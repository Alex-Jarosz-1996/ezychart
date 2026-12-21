import json
import logging
import os
import time
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient

from app.middleware.rate_limit import limiter
from tests.conftest import (
    CSRF_HEADER,
    MOCK_QUOTE,
    SESSION_COOKIE,
    TOKEN_AUDIENCE,
    TOKEN_ISSUER,
    make_session_token,
    session_headers,
)

PASSWORD = "test_password"
MAX_FAILED_LOGINS = 5
LOCKOUT_SECONDS = 15 * 60
LOG_ENTRY = {"level": "error", "message": "boom", "context": {}}


def login(client: TestClient, password: str = PASSWORD, ip: str = "203.0.113.1"):
    return client.post(
        "/api/auth/login", json={"password": password}, headers={"X-Real-IP": ip}
    )


def set_cookie_header(response) -> str:
    return str(response.headers.get("set-cookie", ""))


@pytest.fixture
def quote_ok(finnhub_client):
    finnhub_client.quote.return_value = MOCK_QUOTE


# --- Login ---


def test_login_sets_a_hardened_session_cookie(client: TestClient):
    response = login(client)

    assert response.status_code == 200
    cookie = set_cookie_header(response)
    assert cookie.startswith(f"{SESSION_COOKIE}=")
    attributes = {part.strip().lower() for part in cookie.split(";")[1:]}
    assert {"httponly", "secure", "samesite=strict", "path=/"} <= attributes
    assert "max-age=86400" in attributes
    assert not any(a.startswith("domain=") for a in attributes)


def test_login_token_carries_the_full_claim_set(client: TestClient):
    response = login(client)

    token = response.cookies[SESSION_COOKIE]
    claims = jwt.decode(
        token,
        os.environ["JWT_SECRET"],
        algorithms=["HS256"],
        audience=TOKEN_AUDIENCE,
        issuer=TOKEN_ISSUER,
    )
    assert claims["exp"] - claims["iat"] == 24 * 60 * 60
    assert claims["csrf"] == response.json()["csrf_token"]


def test_login_body_carries_no_token(client: TestClient):
    response = login(client)

    assert set(response.json()) == {"csrf_token"}


def test_each_login_gets_its_own_csrf_token(client: TestClient):
    first = login(client).json()["csrf_token"]
    second = login(client).json()["csrf_token"]

    assert first != second
    assert len(first) >= 32


def test_login_wrong_password_returns_401_and_no_cookie(client: TestClient):
    response = login(client, "wrong")

    assert response.status_code == 401
    assert "Invalid password" in response.json()["detail"]
    assert SESSION_COOKIE not in set_cookie_header(response)


# --- Protected endpoints: the session cookie ---


def test_protected_route_without_cookie_returns_401(client: TestClient):
    response = client.get("/api/quote/AAPL")

    assert response.status_code == 401


def test_protected_route_with_valid_cookie_succeeds(
    client: TestClient, quote_ok, auth_headers
):
    response = client.get("/api/quote/AAPL", headers=auth_headers)

    assert response.status_code == 200


def test_login_cookie_authenticates_later_requests(client: TestClient, quote_ok):
    login(client)

    response = client.get("/api/quote/AAPL")

    assert response.status_code == 200


def test_bearer_header_is_no_longer_accepted(client: TestClient, quote_ok):
    token, _ = make_session_token()

    response = client.get(
        "/api/quote/AAPL", headers={"Authorization": f"Bearer {token}"}
    )

    assert response.status_code == 401


def test_protected_route_with_invalid_token_returns_401(client: TestClient):
    response = client.get("/api/quote/AAPL", headers=session_headers("notavalidtoken"))

    assert response.status_code == 401
    assert "invalid" in response.json()["detail"].lower()


def test_protected_route_with_expired_token_returns_401(client: TestClient, quote_ok):
    token, _ = make_session_token(exp=datetime.now(UTC) - timedelta(hours=1))

    response = client.get("/api/quote/AAPL", headers=session_headers(token))

    assert response.status_code == 401
    assert "expired" in response.json()["detail"].lower()


@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param({"aud": "someone-else"}, id="wrong audience"),
        pytest.param({"iss": "someone-else"}, id="wrong issuer"),
        pytest.param({"aud": None}, id="no audience"),
        pytest.param({"iss": None}, id="no issuer"),
        pytest.param({"exp": None}, id="no expiry"),
        pytest.param({"csrf": None}, id="no csrf claim"),
    ],
)
def test_protected_route_rejects_tokens_with_bad_claims(
    client: TestClient, quote_ok, overrides
):
    token, _ = make_session_token(**overrides)

    response = client.get("/api/quote/AAPL", headers=session_headers(token))

    assert response.status_code == 401


def test_protected_route_rejects_another_algorithm(client: TestClient, quote_ok):
    token, _ = make_session_token()
    claims = jwt.decode(token, options={"verify_signature": False})
    other = jwt.encode(claims, os.environ["JWT_SECRET"], algorithm="HS512")

    response = client.get("/api/quote/AAPL", headers=session_headers(other))

    assert response.status_code == 401


def test_protected_route_rejects_a_token_signed_with_another_secret(
    client: TestClient, quote_ok
):
    token, _ = make_session_token()
    claims = jwt.decode(token, options={"verify_signature": False})
    forged = jwt.encode(claims, "another-secret-" + "x" * 40, algorithm="HS256")

    response = client.get("/api/quote/AAPL", headers=session_headers(forged))

    assert response.status_code == 401


# --- CSRF on writes ---


def test_post_without_csrf_header_returns_403(client: TestClient):
    token, _ = make_session_token()

    response = client.post("/api/log", json=LOG_ENTRY, headers=session_headers(token))

    assert response.status_code == 403
    assert "csrf" in response.json()["detail"].lower()


def test_post_with_wrong_csrf_header_returns_403(client: TestClient):
    token, _ = make_session_token()
    _, other_csrf = make_session_token()

    response = client.post(
        "/api/log", json=LOG_ENTRY, headers=session_headers(token, other_csrf)
    )

    assert response.status_code == 403


def test_post_with_matching_csrf_header_succeeds(client: TestClient, auth_headers):
    response = client.post("/api/log", json=LOG_ENTRY, headers=auth_headers)

    assert response.status_code == 204


def test_get_needs_no_csrf_header(client: TestClient, quote_ok):
    token, _ = make_session_token()

    response = client.get("/api/quote/AAPL", headers=session_headers(token))

    assert response.status_code == 200


def test_csrf_token_from_login_authorises_writes(client: TestClient):
    csrf = login(client).json()["csrf_token"]

    response = client.post("/api/log", json=LOG_ENTRY, headers={CSRF_HEADER: csrf})

    assert response.status_code == 204


# --- Session and logout ---


def test_session_returns_the_csrf_token_for_a_valid_cookie(client: TestClient):
    csrf = login(client).json()["csrf_token"]

    response = client.get("/api/auth/session")

    assert response.status_code == 200
    assert response.json() == {"csrf_token": csrf}


def test_session_without_cookie_returns_401(client: TestClient):
    response = client.get("/api/auth/session")

    assert response.status_code == 401


def test_session_with_expired_cookie_returns_401(client: TestClient):
    token, _ = make_session_token(exp=datetime.now(UTC) - timedelta(minutes=1))

    response = client.get("/api/auth/session", headers=session_headers(token))

    assert response.status_code == 401


def test_logout_clears_the_cookie(client: TestClient):
    login(client)

    response = client.post("/api/auth/logout")

    assert response.status_code == 204
    cookie = set_cookie_header(response).lower()
    assert cookie.startswith(f"{SESSION_COOKIE.lower()}=")
    assert "max-age=0" in cookie
    assert "secure" in cookie
    assert "path=/" in cookie


def test_logout_ends_the_session(client: TestClient):
    login(client)

    client.post("/api/auth/logout")

    assert client.get("/api/auth/session").status_code == 401
    assert client.get("/api/quote/AAPL").status_code == 401


def test_logout_without_a_session_still_succeeds(client: TestClient):
    response = client.post("/api/auth/logout")

    assert response.status_code == 204


# --- Lockout ---


@pytest.fixture
def no_rate_limit(monkeypatch):
    # The 5-per-minute limiter would answer 429 before the lockout does; these
    # tests are about the lockout.
    monkeypatch.setattr(limiter, "enabled", False)


def fail_logins(client: TestClient, times: int, ip: str = "203.0.113.1") -> None:
    for _ in range(times):
        assert login(client, "wrong", ip).status_code == 401


def test_lockout_starts_after_repeated_failures(client: TestClient, no_rate_limit):
    fail_logins(client, MAX_FAILED_LOGINS)

    response = login(client)

    assert response.status_code == 429
    assert "too many failed" in response.json()["detail"].lower()
    assert 0 < int(response.headers["Retry-After"]) <= LOCKOUT_SECONDS
    assert SESSION_COOKIE not in set_cookie_header(response)


def test_failures_below_the_limit_do_not_lock_out(client: TestClient, no_rate_limit):
    fail_logins(client, MAX_FAILED_LOGINS - 1)

    assert login(client).status_code == 200


def test_a_successful_login_resets_the_failure_count(client: TestClient, no_rate_limit):
    fail_logins(client, MAX_FAILED_LOGINS - 1)
    assert login(client).status_code == 200

    fail_logins(client, MAX_FAILED_LOGINS - 1)

    assert login(client).status_code == 200


def test_lockout_is_per_client_ip(client: TestClient, no_rate_limit):
    fail_logins(client, MAX_FAILED_LOGINS, ip="203.0.113.1")

    assert login(client, ip="203.0.113.2").status_code == 200


def test_lockout_resets_after_the_window(client: TestClient, no_rate_limit, mocker):
    fail_logins(client, MAX_FAILED_LOGINS)
    assert login(client).status_code == 429

    # Redis expires the counter on its own clock; move that clock past the window.
    later = time.time() + LOCKOUT_SECONDS + 1
    mocker.patch("fakeredis._socket._base.time.time", return_value=later)

    assert login(client).status_code == 200


@pytest.mark.parametrize("password", [PASSWORD, "wrong"], ids=["right", "wrong"])
def test_login_fails_closed_when_redis_is_unavailable(
    client: TestClient, redis_server, password
):
    redis_server.connected = False

    response = login(client, password)

    assert response.status_code == 503
    assert SESSION_COOKIE not in set_cookie_header(response)


# --- Security logging ---


def logged_messages(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.name == "app.services.auth"]


def test_logins_are_logged(client: TestClient, caplog, no_rate_limit):
    caplog.set_level(logging.INFO, logger="app.services.auth")

    login(client, "wrong")
    login(client)
    fail_logins(client, MAX_FAILED_LOGINS)
    login(client)

    messages = logged_messages(caplog)
    assert messages.count("login failed") == 1 + MAX_FAILED_LOGINS
    assert messages.count("login succeeded") == 1
    assert messages.count("login locked out") == 1


def test_login_logs_never_contain_the_password(client: TestClient, caplog):
    caplog.set_level(logging.DEBUG)

    login(client, "a-guess-that-must-not-be-logged")
    login(client)

    text = json.dumps([r.getMessage() for r in caplog.records])
    assert "a-guess-that-must-not-be-logged" not in text
    assert PASSWORD not in text


# --- Unchanged ---


def test_health_endpoint_returns_ok(client: TestClient):
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
