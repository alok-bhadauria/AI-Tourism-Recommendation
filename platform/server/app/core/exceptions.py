"""Standardized internal error codes and FastAPI exception handlers."""

from typing import Any

from fastapi import Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class ErrorCode:
    AUTH_INVALID_CREDENTIALS = "AUTH_INVALID_CREDENTIALS"
    AUTH_SESSION_EXPIRED = "AUTH_SESSION_EXPIRED"
    AUTH_OAUTH_FAILED = "AUTH_OAUTH_FAILED"
    AUTH_FORBIDDEN = "AUTH_FORBIDDEN"
    AUTH_CSRF_INVALID = "AUTH_CSRF_INVALID"

    QUOTA_GUEST_EXCEEDED = "QUOTA_GUEST_EXCEEDED"
    RATE_LIMIT_EXCEEDED = "RATE_LIMIT_EXCEEDED"

    VALID_SCHEMA_ERROR = "VALID_SCHEMA_ERROR"
    VALID_BUDGET_CONFLICT = "VALID_BUDGET_CONFLICT"
    VALID_EXCLUSION_VIOLATION = "VALID_EXCLUSION_VIOLATION"

    NOT_FOUND_DESTINATION = "NOT_FOUND_DESTINATION"
    NOT_FOUND_TRIP = "NOT_FOUND_TRIP"
    NOT_FOUND_SHARE_TOKEN = "NOT_FOUND_SHARE_TOKEN"
    NOT_FOUND_USER = "NOT_FOUND_USER"
    CONFLICT_RESOURCE = "CONFLICT_RESOURCE"

    AI_PROVIDER_UNAVAILABLE = "AI_PROVIDER_UNAVAILABLE"
    AI_REQUEST_CANCELLED = "AI_REQUEST_CANCELLED"
    EXT_WEATHER_UNAVAILABLE = "EXT_WEATHER_UNAVAILABLE"
    EXT_OSM_RATE_LIMITED = "EXT_OSM_RATE_LIMITED"
    EXT_DB_UNAVAILABLE = "EXT_DB_UNAVAILABLE"

    INTERNAL_ERROR = "INTERNAL_ERROR"


class AppError(Exception):
    """Domain/HTTP error mapped cleanly to IntelliWander's standardized error envelope."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
        recovery_hint: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.recovery_hint = recovery_hint
        self.details = details or {}


def build_error_payload(
    *,
    code: str,
    message: str,
    request_id: str,
    recovery_hint: str | None = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    error_body: dict[str, Any] = {
        "code": code,
        "message": message,
        "details": details or {},
        "requestId": request_id,
    }
    if recovery_hint:
        error_body["recoveryHint"] = recovery_hint
    return {"success": False, "error": error_body}


async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "req_unknown")
    telemetry = getattr(request.app.state, "telemetry", None)
    if telemetry is not None:
        telemetry.record_error_code(exc.code)
    return JSONResponse(
        status_code=exc.status_code,
        content=build_error_payload(
            code=exc.code,
            message=exc.message,
            recovery_hint=exc.recovery_hint,
            details=exc.details,
            request_id=request_id,
        ),
    )


async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "req_unknown")
    field_errors = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", []))
        field_errors.append({"field": loc, "message": err.get("msg", "Invalid value")})

    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content=build_error_payload(
            code=ErrorCode.VALID_SCHEMA_ERROR,
            message="One or more request fields failed validation.",
            recovery_hint="Correct the highlighted input fields and try again.",
            details={"fieldErrors": field_errors},
            request_id=request_id,
        ),
    )


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "req_unknown")
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content=build_error_payload(
            code=ErrorCode.INTERNAL_ERROR,
            message="An unexpected internal server error occurred.",
            recovery_hint="Please retry shortly. If the issue persists, reference the requestId.",
            request_id=request_id,
        ),
    )
