from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    password: str = Field(..., max_length=256)


class SessionResponse(BaseModel):
    csrf_token: str
