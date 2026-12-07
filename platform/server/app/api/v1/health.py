"""Liveness and readiness endpoints for IntelliWander."""

from datetime import datetime, timezone

from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse

from app.core.exceptions import ErrorCode, build_error_payload
from app.core.responses import CamelModel, ResponseMeta, SuccessEnvelope
from app.database.indexes import EXPECTED_COLLECTIONS

router = APIRouter()


class HealthStatusData(CamelModel):
    status: str
    app_name: str
    version: str
    environment: str
    timestamp: datetime


class ReadinessData(CamelModel):
    status: str
    database_connected: bool
    database_latency_ms: float | None
    database_name: str
    expected_collections_count: int
    present_collections_count: int
    missing_collections: list[str]
    integrations: dict[str, bool]


@router.get(
    "/health",
    response_model=SuccessEnvelope[HealthStatusData],
    summary="Service liveness check",
)
async def get_health(request: Request) -> SuccessEnvelope[HealthStatusData]:
    settings = request.app.state.settings
    request_id = getattr(request.state, "request_id", "req_unknown")
    return SuccessEnvelope(
        data=HealthStatusData(
            status="ok",
            app_name=settings.APP_NAME,
            version=settings.APP_VERSION,
            environment=settings.APP_ENV,
            timestamp=datetime.now(timezone.utc),
        ),
        meta=ResponseMeta(request_id=request_id),
    )


@router.get(
    "/health/ready",
    response_model=SuccessEnvelope[ReadinessData],
    summary="Database connectivity and service readiness check",
)
async def get_readiness(request: Request) -> SuccessEnvelope[ReadinessData] | JSONResponse:
    settings = request.app.state.settings
    request_id = getattr(request.state, "request_id", "req_unknown")
    db_manager = getattr(request.app.state, "db_manager", None)

    if db_manager is None or db_manager.database is None:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=build_error_payload(
                code=ErrorCode.EXT_DB_UNAVAILABLE,
                message="Database client is not connected.",
                recovery_hint="Verify MongoDB Atlas credentials and network whitelist.",
                request_id=request_id,
            ),
        )

    ping_ok, latency_ms, err = await db_manager.ping()
    if not ping_ok:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=build_error_payload(
                code=ErrorCode.EXT_DB_UNAVAILABLE,
                message="Database readiness ping failed.",
                recovery_hint="Check MongoDB Atlas connectivity and retry.",
                details={"reason": err or "ping_failed"},
                request_id=request_id,
            ),
        )

    present = set(await db_manager.database.list_collection_names())
    missing = [c for c in EXPECTED_COLLECTIONS if c not in present]

    integrations = {
        "googleOAuth": settings.is_google_oauth_configured,
        "openRouterAi": settings.is_openrouter_configured,
        "openWeatherMap": settings.is_weather_configured,
        "tensorflowReranker": settings.ENABLE_TF_RERANKER,
    }

    payload = ReadinessData(
        status="ready" if not missing else "degraded_missing_collections",
        database_connected=True,
        database_latency_ms=latency_ms,
        database_name=settings.MONGODB_DATABASE,
        expected_collections_count=len(EXPECTED_COLLECTIONS),
        present_collections_count=len(EXPECTED_COLLECTIONS) - len(missing),
        missing_collections=missing,
        integrations=integrations,
    )
    return SuccessEnvelope(data=payload, meta=ResponseMeta(request_id=request_id))
