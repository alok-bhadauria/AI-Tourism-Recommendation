"""Standalone CLI script to verify MongoDB Atlas connectivity, initialize indexes, and seed catalog."""

import argparse
import asyncio
import json
import sys

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.database.client import DatabaseManager
from app.database.indexes import ensure_collections_and_indexes
from app.database.seed import seed_curated_catalog


async def run_init(*, force_seed: bool = False) -> int:
    settings = get_settings()
    configure_logging(settings.APP_LOG_LEVEL)

    manager = DatabaseManager()
    connected = await manager.connect(settings)
    if not connected or manager.database is None:
        print(json.dumps({"success": False, "error": manager.last_error}))
        return 1

    try:
        ping_ok, latency_ms, ping_err = await manager.ping()
        summary = await ensure_collections_and_indexes(manager.database)
        seed_summary = await seed_curated_catalog(manager.database, force=force_seed)
        collections = sorted(await manager.database.list_collection_names())
        print(
            json.dumps(
                {
                    "success": ping_ok,
                    "database": settings.MONGODB_DATABASE,
                    "latencyMs": latency_ms,
                    "collectionsPresent": collections,
                    "createdNow": summary["createdCollections"],
                    "indexesEnsured": summary["indexesEnsured"],
                    "seedSummary": seed_summary,
                    "error": ping_err,
                },
                indent=2,
            )
        )
        return 0 if ping_ok else 1
    finally:
        await manager.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Initialize IntelliWander MongoDB collections and seed catalog.")
    parser.add_argument("--force-seed", action="store_true", help="Overwrite curated seed destinations.")
    args = parser.parse_args()
    sys.exit(asyncio.run(run_init(force_seed=args.force_seed)))
