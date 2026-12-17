class ServiceError(Exception):
    """A failure the client should hear about, with a message safe to show."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message

    @property
    def headers(self) -> dict[str, str]:
        return {}


class NotFoundError(ServiceError):
    pass


class RateLimitedError(ServiceError):
    pass


class UpstreamError(ServiceError):
    """A provider answered, but with an error."""


class UpstreamUnavailableError(ServiceError):
    """A provider could not be reached."""


class InvalidCredentialsError(ServiceError):
    pass


class SessionExpiredError(ServiceError):
    pass


class InvalidSessionError(ServiceError):
    pass


class LoginLockedError(ServiceError):
    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__("Too many failed logins, try again later")
        self.retry_after_seconds = retry_after_seconds

    @property
    def headers(self) -> dict[str, str]:
        return {"Retry-After": str(self.retry_after_seconds)}
