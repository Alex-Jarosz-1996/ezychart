"""Central, validated configuration.

Every environment variable the backend reads is declared here and checked once,
at import. Anything missing or malformed stops the process at startup with a
message naming the variable — the same fail-fast contract the gateway and
backtest services already have, instead of surfacing as a 500 on the first
request that happens to need the value.

Precedence is pydantic-settings' default: real environment variables win over
the .env file, which is what lets tests and Docker override without touching
the file on disk.
"""

import sys

from pydantic import Field, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # --- Security-critical. There is no safe default for either of these. ---
    #
    # APP_PASSWORD previously fell back to "" when unset, and
    # hmac.compare_digest("", "") is True — so a missing password turned the
    # login endpoint into an open door that issued valid 24h tokens. Requiring
    # it here is the fix; the length floor stops a trivially guessable value
    # being set by accident.
    #
    # JWT_SECRET is the HS256 signing key. HS256 uses a 256-bit digest, so a
    # secret shorter than 32 characters weakens the signature.
    jwt_secret: str = Field(min_length=32)
    app_password: str = Field(min_length=8)

    # --- External API keys the app has always refused to start without. ---
    finnhub_api_key: str = Field(min_length=1)
    massive_api_key: str = Field(min_length=1)

    # --- Optional keys. Absent means the matching feature fails at request
    #     time, which is the behaviour these already had. ---
    fmp_api_key: str = ""
    stockdata_api_key: str = ""
    openrouter_api_key: str = ""
    openrouter_model: str = ""

    # --- Infrastructure ---
    # None means "no Redis configured": the rate limiter falls back to
    # in-memory storage and mcp_service falls back to localhost. A default
    # here would make the limiter always attempt a connection.
    redis_url: str | None = None
    cors_origins: str = "http://localhost:5173,http://localhost:5174"

    @property
    def cors_origin_list(self) -> list[str]:
        """CORS_ORIGINS parsed from its comma-separated form."""
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


def _load() -> Settings:
    try:
        # mypy sees the required fields as constructor arguments and cannot know
        # pydantic-settings fills them from the environment, hence the ignore.
        return Settings()  # type: ignore[call-arg]
    except ValidationError as exc:
        # Print rather than log: this runs before logging is configured, and the
        # message needs to survive whatever the container does with stdout.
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


settings = _load()
