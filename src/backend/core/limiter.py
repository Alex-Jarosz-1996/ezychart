from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request

from core.settings import settings


def _real_ip(request: Request) -> str:
    return request.headers.get("X-Real-IP") or get_remote_address(request)


# Back the limiter with Redis so counters are shared across worker processes and
# survive restarts. Falls back to in-memory storage when REDIS_URL is unset
# (e.g. local dev, tests) so no Redis connection is required to run.
_storage_uri = settings.redis_url

limiter = (
    Limiter(key_func=_real_ip, storage_uri=_storage_uri)
    if _storage_uri
    else Limiter(key_func=_real_ip)
)
