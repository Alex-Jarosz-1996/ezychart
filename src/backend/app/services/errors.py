class ServiceError(Exception):
    """A failure the client should hear about, with a message safe to show."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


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
