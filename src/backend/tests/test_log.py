import io
import json
import logging

from fastapi.testclient import TestClient

from routes.log import _MAX_CONTEXT_KEYS, _MAX_VALUE_LENGTH


def _capture(client: TestClient, headers, **payload):
    """POST /api/log and return (response, parsed log record).

    The root handler is a StreamHandler configured in main; swapping its stream
    is the cheapest way to read exactly what the JSON formatter emitted.
    """
    handler = logging.getLogger().handlers[0]
    assert isinstance(handler, logging.StreamHandler)

    buffer, original = io.StringIO(), handler.stream
    handler.stream = buffer
    try:
        response = client.post("/api/log", json=payload, headers=headers)
    finally:
        handler.stream = original

    lines = [line for line in buffer.getvalue().splitlines() if line.strip()]
    record = json.loads(lines[0]) if lines else None
    return response, record


def test_log_requires_auth(client: TestClient):
    response = client.post("/api/log", json={"level": "info", "message": "hi"})
    assert response.status_code in (401, 403)


def test_log_accepts_entry(client: TestClient, auth_headers):
    response, record = _capture(
        client, auth_headers, level="info", message="page view", context={"path": "/x"}
    )
    assert response.status_code == 204
    assert record["msg"] == "page view"
    assert record["source"] == "frontend"
    assert record["context"] == {"path": "/x"}


# Context used to be spread across the record, letting a caller set the very
# keys the JSON formatter writes and pass off a routine event as a CRITICAL
# from another logger at another time.
def test_context_cannot_forge_record_fields(client: TestClient, auth_headers):
    response, record = _capture(
        client,
        auth_headers,
        level="info",
        message="routine page view",
        context={
            "ts": "1999-01-01T00:00:00",
            "level": "CRITICAL",
            "logger": "kernel.panic",
            "source": "not-the-frontend",
        },
    )

    assert response.status_code == 204
    assert record["level"] == "INFO"
    assert record["logger"] == "frontend"
    assert record["source"] == "frontend"
    assert record["ts"] != "1999-01-01T00:00:00"
    # The attempt is preserved as caller data, plainly nested.
    assert record["context"]["level"] == "CRITICAL"


# Passing a reserved LogRecord attribute to extra= raises KeyError inside
# logging, which surfaced as a 500.
def test_reserved_logrecord_names_do_not_error(client: TestClient, auth_headers):
    for name in ("name", "args", "message", "created", "levelno"):
        response, _ = _capture(
            client, auth_headers, level="info", message="probe", context={name: "x"}
        )
        assert response.status_code == 204, f"context key {name!r} broke the endpoint"


def test_context_key_count_is_capped(client: TestClient, auth_headers):
    response, record = _capture(
        client,
        auth_headers,
        level="info",
        message="probe",
        context={f"k{i}": i for i in range(_MAX_CONTEXT_KEYS * 10)},
    )
    assert response.status_code == 204
    assert len(record["context"]) == _MAX_CONTEXT_KEYS


def test_context_value_length_is_capped(client: TestClient, auth_headers):
    response, record = _capture(
        client,
        auth_headers,
        level="info",
        message="probe",
        context={"blob": "A" * 100_000},
    )
    assert response.status_code == 204
    assert len(record["context"]["blob"]) == _MAX_VALUE_LENGTH


def test_context_nested_structures_are_flattened(client: TestClient, auth_headers):
    response, record = _capture(
        client,
        auth_headers,
        level="info",
        message="probe",
        context={"nested": {"deep": [1, 2, {"deeper": True}]}},
    )
    assert response.status_code == 204
    assert isinstance(record["context"]["nested"], str)


def test_context_preserves_primitive_types(client: TestClient, auth_headers):
    response, record = _capture(
        client,
        auth_headers,
        level="info",
        message="probe",
        context={"count": 3, "ratio": 1.5, "ok": True, "missing": None},
    )
    assert response.status_code == 204
    assert record["context"] == {
        "count": 3,
        "ratio": 1.5,
        "ok": True,
        "missing": None,
    }


def test_log_level_maps_to_severity(client: TestClient, auth_headers):
    for level, expected in (("info", "INFO"), ("warn", "WARNING"), ("error", "ERROR")):
        _, record = _capture(client, auth_headers, level=level, message="probe")
        assert record["level"] == expected


def test_rejects_unknown_level(client: TestClient, auth_headers):
    response = client.post(
        "/api/log", json={"level": "fatal", "message": "x"}, headers=auth_headers
    )
    assert response.status_code == 422


def test_rejects_overlong_message(client: TestClient, auth_headers):
    response = client.post(
        "/api/log", json={"level": "info", "message": "A" * 501}, headers=auth_headers
    )
    assert response.status_code == 422
