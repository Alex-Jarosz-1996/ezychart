from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request

from core.settings import settings


def _real_ip(request: Request) -> str:
    return request.headers.get("X-Real-IP") or get_remote_address(request)


# Back the limiter with Redis so counters are shared across worker processes and
# survive restarts. An unset REDIS_URL (local dev, tests) means in-memory storage.
limiter = Limiter(key_func=_real_ip, storage_uri=settings.redis_url)
