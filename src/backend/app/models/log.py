import logging
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field, field_validator

# Bounds on caller-supplied context. Generous enough for what the frontend
# sends — ErrorBoundary truncates stacks at 500 characters — while capping a
# single entry at roughly 15 KB.
MAX_CONTEXT_KEYS = 25
MAX_KEY_LENGTH = 64
MAX_VALUE_LENGTH = 512


class LogLevel(StrEnum):
    INFO = "info"
    WARN = "warn"
    ERROR = "error"

    @property
    def severity(self) -> int:
        return _SEVERITY[self]


_SEVERITY = {
    LogLevel.INFO: logging.INFO,
    LogLevel.WARN: logging.WARNING,
    LogLevel.ERROR: logging.ERROR,
}


class LogEntry(BaseModel):
    level: LogLevel = LogLevel.INFO
    message: str = Field(..., max_length=500)
    context: dict[str, Any] = Field(default_factory=dict)

    @field_validator("context")
    @classmethod
    def _bound_context(cls, value: dict[str, Any]) -> dict[str, Any]:
        """Cap the size of caller-supplied context.

        Unbounded, a single request could write a multi-megabyte log line. With
        Docker's rotation set to 10 MB across 5 files, a couple of dozen of
        those would roll every other log off disk.
        """
        bounded: dict[str, Any] = {}
        for key, item in list(value.items())[:MAX_CONTEXT_KEYS]:
            name = str(key)[:MAX_KEY_LENGTH]
            if item is None or isinstance(item, bool | int | float):
                bounded[name] = item
            else:
                # Lists, dicts and anything else become bounded strings rather
                # than arbitrarily deep structures in the log record.
                bounded[name] = str(item)[:MAX_VALUE_LENGTH]
        return bounded
