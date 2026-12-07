"""FastAPI application factory, lifecycle management, services, and security middleware."""

import logging
import uuid
from contextlib import asynccontextmanager

import anyio
from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.docs import get_redoc_html, get_swagger_ui_html
from fastapi.responses import FileResponse, HTMLResponse

from app.api.v1 import api_v1_router
from app.core.config import REPO_ROOT, Settings, get_settings
from app.core.exceptions import (
    AppError,
    app_error_handler,
    unhandled_exception_handler,
    validation_error_handler,
)
from app.core.logging import configure_logging
from app.core.middleware import (
    RequestSizeLimitMiddleware,
    SlidingWindowLimiter,
    TelemetryRecorder,
)
from app.database.client import DatabaseManager
from app.database.indexes import ensure_collections_and_indexes
from app.database.seed import seed_curated_catalog
from app.integrations.openrouter import OpenRouterGateway
from app.integrations.osm import OSMService
from app.integrations.weather import WeatherService
from app.ml.reranker import load_reranker
from app.ml.scorer import HybridRecommendationEngine, ScoringWeights

logger = logging.getLogger(__name__)


def create_app(settings_override: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI modular monolith application."""
    settings = settings_override or get_settings()
    configure_logging(settings.APP_LOG_LEVEL)

    telemetry = TelemetryRecorder()
    rate_limiter = SlidingWindowLimiter()
    openrouter = OpenRouterGateway(settings, telemetry=telemetry)
    weather_service = WeatherService(settings, telemetry=telemetry)
    osm_service = OSMService(settings, telemetry=telemetry)
    reranker = load_reranker(enable_tf=settings.ENABLE_TF_RERANKER)
    ml_engine = HybridRecommendationEngine(
        weights=ScoringWeights(
            interest=settings.ML_WEIGHT_INTEREST,
            budget=settings.ML_WEIGHT_BUDGET,
            season=settings.ML_WEIGHT_SEASON,
            duration=settings.ML_WEIGHT_DURATION,
        ),
        reranker=reranker,
    )

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        db_manager = DatabaseManager()
        application.state.settings = settings
        application.state.db_manager = db_manager
        application.state.telemetry = telemetry
        application.state.rate_limiter = rate_limiter
        application.state.openrouter = openrouter
        application.state.weather_service = weather_service
        application.state.osm_service = osm_service
        application.state.ml_engine = ml_engine

        connected = await db_manager.connect(settings)
        if connected and db_manager.database is not None:
            try:
                summary = await ensure_collections_and_indexes(db_manager.database)
                seed_res = await seed_curated_catalog(db_manager.database)
                catalog = await db_manager.database["destinations"].find({}).to_list(length=500)
                await anyio.to_thread.run_sync(ml_engine.fit_catalog, catalog)
                logger.info(
                    "Database ready (%d collections, %d destinations indexed for TF-IDF).",
                    len(summary["expectedCollections"]),
                    seed_res["totalDestinations"],
                )
            except Exception as exc:
                logger.warning("Startup bootstrap warning (%s).", type(exc).__name__)
        else:
            logger.warning("Starting server with unavailable MongoDB connection.")

        yield

        await db_manager.close()

    docs_enabled = settings.APP_ENV != "production"

    application = FastAPI(
        title=f"{settings.APP_NAME} API",
        version=settings.APP_VERSION,
        description="IntelliWander — AI-Powered Tourism Recommendation & Trip Intelligence API",
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )
    application.state.settings = settings
    application.state.telemetry = telemetry
    application.state.rate_limiter = rate_limiter
    application.state.openrouter = openrouter
    application.state.weather_service = weather_service
    application.state.osm_service = osm_service
    application.state.ml_engine = ml_engine

    application.add_middleware(RequestSizeLimitMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "X-Request-ID"],
    )

    @application.middleware("http")
    async def request_context_and_security_headers(request: Request, call_next) -> Response:
        request_id = request.headers.get("X-Request-ID") or f"req_{uuid.uuid4().hex[:12]}"
        request.state.request_id = request_id

        response = await call_next(request)
        telemetry.record_request(response.status_code)
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "geolocation=(), camera=(), microphone=()"
        return response

    application.add_exception_handler(AppError, app_error_handler)
    application.add_exception_handler(RequestValidationError, validation_error_handler)
    application.add_exception_handler(Exception, unhandled_exception_handler)

    _fallback_brand_svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">'
        '<rect x="2" y="2" width="60" height="60" rx="14" fill="#0f766e"/>'
        '<g transform="translate(12,12) scale(1.6667)" stroke="#ffffff" stroke-width="2" '
        'stroke-linecap="round" stroke-linejoin="round">'
        '<circle cx="12" cy="12" r="10"/>'
        '<polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>'
        "</g></svg>"
    )
    _public_dir = REPO_ROOT / "platform" / "client" / "public"

    @application.get("/favicon.svg", include_in_schema=False)
    async def brand_favicon_svg() -> Response:
        svg_path = _public_dir / "favicon.svg"
        if svg_path.exists():
            return FileResponse(svg_path, media_type="image/svg+xml")
        return Response(content=_fallback_brand_svg, media_type="image/svg+xml")

    @application.get("/favicon.ico", include_in_schema=False)
    async def brand_favicon_ico() -> Response:
        ico_path = _public_dir / "favicon.ico"
        if ico_path.exists():
            return FileResponse(ico_path, media_type="image/x-icon")
        return Response(content=_fallback_brand_svg, media_type="image/svg+xml")

    if docs_enabled:

        @application.get("/docs", include_in_schema=False)
        async def custom_swagger_ui() -> HTMLResponse:
            return get_swagger_ui_html(
                openapi_url=application.openapi_url or "/openapi.json",
                title=f"{application.title} - Swagger UI",
                swagger_favicon_url="/favicon.svg?v=iw2",
            )

        @application.get("/redoc", include_in_schema=False)
        async def custom_redoc_ui() -> HTMLResponse:
            return get_redoc_html(
                openapi_url=application.openapi_url or "/openapi.json",
                title=f"{application.title} - ReDoc",
                redoc_favicon_url="/favicon.svg?v=iw2",
            )

    application.include_router(api_v1_router, prefix=settings.API_V1_PREFIX)
    return application


app = create_app()
