"""Native async MongoDB Atlas connection lifecycle management."""

import inspect
import logging
import time
from typing import Any

from fastapi import Request
from pymongo import AsyncMongoClient
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import PyMongoError

from app.core.config import Settings
from app.core.exceptions import AppError, ErrorCode

logger = logging.getLogger(__name__)


class DatabaseManager:
    """Manages native PyMongo AsyncMongoClient lifecycle and health checks."""

    def __init__(self) -> None:
        self._client: AsyncMongoClient[dict[str, Any]] | None = None
        self._db: AsyncDatabase[dict[str, Any]] | None = None
        self._last_error: str | None = None

    @property
    def client(self) -> AsyncMongoClient[dict[str, Any]] | None:
        return self._client

    @property
    def database(self) -> AsyncDatabase[dict[str, Any]] | None:
        return self._db

    @property
    def last_error(self) -> str | None:
        return self._last_error

    async def connect(self, settings: Settings) -> bool:
        """Create AsyncMongoClient and verify connectivity via Atlas ping."""
        try:
            uri = settings.get_mongodb_uri()
            self._client = AsyncMongoClient(
                uri,
                serverSelectionTimeoutMS=settings.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
                tz_aware=True,
                appname=settings.MONGODB_APP_NAME,
            )
            self._db = self._client[settings.MONGODB_DATABASE]
            await self._client.admin.command("ping")
            self._last_error = None
            logger.info("Connected to MongoDB database '%s'.", settings.MONGODB_DATABASE)
            return True
        except PyMongoError as exc:
            self._last_error = f"MongoDB connectivity error: {type(exc).__name__}"
            logger.error("Failed initial MongoDB connection (%s).", type(exc).__name__)
            return False

    async def ping(self) -> tuple[bool, float | None, str | None]:
        """Verify live MongoDB ping and measure latency in milliseconds."""
        if self._client is None:
            return False, None, self._last_error or "Database client is not initialized"

        started = time.perf_counter()
        try:
            await self._client.admin.command("ping")
            latency_ms = round((time.perf_counter() - started) * 1000, 2)
            self._last_error = None
            return True, latency_ms, None
        except PyMongoError as exc:
            self._last_error = f"{type(exc).__name__}"
            return False, None, self._last_error

    async def close(self) -> None:
        """Close the underlying PyMongo async client cleanly."""
        if self._client is not None:
            result = self._client.close()
            if inspect.isawaitable(result):
                await result
            self._client = None
            self._db = None
            logger.info("MongoDB client closed cleanly.")


def get_database(request: Request) -> AsyncDatabase[dict[str, Any]]:
    """FastAPI dependency returning active AsyncDatabase or raising structured 503."""
    db_manager: DatabaseManager | None = getattr(request.app.state, "db_manager", None)
    if db_manager is None or db_manager.database is None:
        raise AppError(
            code=ErrorCode.EXT_DB_UNAVAILABLE,
            message="Database service is currently unavailable.",
            status_code=503,
            recovery_hint="Check MongoDB Atlas network access and configuration, then retry.",
        )
    return db_manager.database
