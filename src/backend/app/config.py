"""Central, validated configuration.

Every environment variable the backend reads is declared here and checked once,
at startup. Anything missing or malformed stops the process with a message
naming the variable, instead of surfacing as a 500 on the first request that
needs the value. Real environment variables win over the .env file.
"""

import sys
from functools import lru_cache

from pydantic import Field, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # A missing APP_PASSWORD once made hmac.compare_digest("", "") true and the
    # login endpoint an open door, so both secrets are required. HS256 uses a
    # 256-bit digest, so a JWT secret under 32 characters weakens the signature.
    jwt_secret: str = Field(min_length=32)
    app_password: str = Field(min_length=8)

    finnhub_api_key: str = Field(min_length=1)
    massive_api_key: str = Field(min_length=1)

    # Optional: absent means the matching feature fails at request time.
    fmp_api_key: str = ""
    stockdata_api_key: str = ""
    openrouter_api_key: str = ""
    # A model tried before the free models found automatically.
    openrouter_model: str = ""

    # None means no Redis: the rate limiter falls back to in-memory storage.
    redis_url: str | None = None
    cors_origins: str = "http://localhost:5173,http://localhost:5174"
    # Interactive API docs (/docs, /openapi.json) stay off unless asked for.
    enable_docs: bool = False

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:
        # Print rather than log: this runs before logging is configured.
        print("FATAL: invalid configuration — refusing to start\n", file=sys.stderr)
        for err in exc.errors():
            var = str(err["loc"][0]).upper() if err["loc"] else "?"
            print(f"  {var}: {err['msg']}", file=sys.stderr)
        print(
            "\nSet these in the environment or in src/backend/.env "
            "(see src/backend/.env.example).",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
