"""Engine-to-engine authentication: every internal request carries X-Service-Key."""

from __future__ import annotations

import hmac

from fastapi import Header, HTTPException

from .config import get_settings


def require_service_key(x_service_key: str | None = Header(default=None)) -> None:
    if not x_service_key or not hmac.compare_digest(x_service_key, get_settings().service_key):
        raise HTTPException(status_code=401, detail="Missing or invalid service key")


def service_headers() -> dict[str, str]:
    return {"X-Service-Key": get_settings().service_key}


def field_error(field: str, message: str) -> HTTPException:
    """422 in FastAPI's own shape, so the frontend can show the message under the field."""
    return HTTPException(status_code=422, detail=[{"loc": ["body", field], "msg": message, "type": "value_error"}])


def field_errors(errors: dict[str, str]) -> HTTPException:
    return HTTPException(
        status_code=422,
        detail=[{"loc": ["body", k], "msg": v, "type": "value_error"} for k, v in errors.items()],
    )
