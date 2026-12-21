import io
import json
import logging

from fastapi.testclient import TestClient


def test_api_docs_are_off_by_default(client: TestClient):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404, path


def test_request_id_is_echoed_and_present_in_handler_logs(
    client: TestClient, auth_headers
):
    handler = logging.getLogger().handlers[0]
    assert isinstance(handler, logging.StreamHandler)
    buffer, original = io.StringIO(), handler.stream
    handler.stream = buffer
    try:
        response = client.post(
            "/api/log",
            json={"message": "probe"},
            headers={**auth_headers, "X-Request-ID": "req-123"},
        )
    finally:
        handler.stream = original

    assert response.headers["X-Request-ID"] == "req-123"
    records = [json.loads(line) for line in buffer.getvalue().splitlines() if line]
    assert records
    assert all(record["request_id"] == "req-123" for record in records)


def test_request_id_is_generated_when_absent(client: TestClient):
    response = client.get("/health")

    assert len(response.headers["X-Request-ID"]) == 12
