"""Declarative MongoDB collections and index initialization matching docs/database-schema.md."""

import logging
from typing import Any

from pymongo import ASCENDING, DESCENDING, GEOSPHERE, TEXT, IndexModel
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import CollectionInvalid, PyMongoError

logger = logging.getLogger(__name__)

EXPECTED_COLLECTIONS: tuple[str, ...] = (
    "users",
    "user_preferences",
    "destinations",
    "researched_destinations",
    "attractions",
    "recommendations",
    "trips",
    "saved_itineraries",
    "packing_templates",
)

RECOMMENDATION_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days

COLLECTION_INDEXES: dict[str, list[IndexModel]] = {
    "users": [
        IndexModel([("email", ASCENDING)], name="uniq_users_email", unique=True),
        IndexModel(
            [("oauth_providers.provider", ASCENDING), ("oauth_providers.provider_user_id", ASCENDING)],
            name="idx_users_oauth_provider",
            sparse=True,
        ),
        IndexModel([("role", ASCENDING)], name="idx_users_role"),
    ],
    "user_preferences": [
        IndexModel([("user_id", ASCENDING)], name="uniq_pref_user_id", unique=True),
    ],
    "destinations": [
        IndexModel([("slug", ASCENDING)], name="uniq_dest_slug", unique=True),
        IndexModel(
            [("name", TEXT), ("country", TEXT), ("summary", TEXT)],
            name="txt_dest_search",
        ),
        IndexModel([("geo_coords", GEOSPHERE)], name="geo_dest_coords"),
        IndexModel([("country", ASCENDING), ("difficulty_level", ASCENDING)], name="idx_dest_country_diff"),
        IndexModel([("tags", ASCENDING)], name="idx_dest_tags"),
    ],
    "attractions": [
        IndexModel([("dest_id", ASCENDING), ("poi_type", ASCENDING)], name="idx_attr_dest_poi_type"),
        IndexModel([("osm_id", ASCENDING)], name="uniq_attr_osm_id", unique=True, sparse=True),
        IndexModel([("geo_coords", GEOSPHERE)], name="geo_attr_coords"),
    ],
    "recommendations": [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_rec_user_created"),
        IndexModel(
            [("created_at", ASCENDING)],
            name="ttl_rec_created_at",
            expireAfterSeconds=RECOMMENDATION_TTL_SECONDS,
        ),
    ],
    "trips": [
        IndexModel([("user_id", ASCENDING), ("updated_at", DESCENDING)], name="idx_trips_user_updated"),
        IndexModel([("share_token", ASCENDING)], name="uniq_trips_share_token", unique=True, sparse=True),
    ],
    "saved_itineraries": [
        IndexModel([("trip_id", ASCENDING)], name="uniq_itinerary_trip_id", unique=True),
    ],
    "researched_destinations": [
        IndexModel([("slug", ASCENDING)], name="uniq_res_dest_slug", unique=True),
        IndexModel([("geo_coords", GEOSPHERE)], name="geo_res_dest_coords"),
        IndexModel(
            [("fetched_at", ASCENDING)],
            name="ttl_res_dest_fetched_at",
            expireAfterSeconds=RECOMMENDATION_TTL_SECONDS,
        ),
    ],
    "packing_templates": [
        IndexModel([("user_id", ASCENDING), ("updated_at", DESCENDING)], name="idx_pack_tpl_user_updated"),
    ],
}


async def ensure_collections_and_indexes(db: AsyncDatabase[dict[str, Any]]) -> dict[str, Any]:
    """Ensure all 7 expected collections exist and apply all documented indexes idempotently."""
    existing = set(await db.list_collection_names())
    created_collections: list[str] = []
    index_counts: dict[str, int] = {}

    for collection_name in EXPECTED_COLLECTIONS:
        if collection_name not in existing:
            try:
                await db.create_collection(collection_name)
                created_collections.append(collection_name)
            except CollectionInvalid:
                pass
            except PyMongoError as exc:
                logger.warning("Could not create collection '%s': %s", collection_name, type(exc).__name__)
                raise

        indexes = COLLECTION_INDEXES.get(collection_name, [])
        if indexes:
            created = await db[collection_name].create_indexes(indexes)
            index_counts[collection_name] = len(created)
        else:
            index_counts[collection_name] = 0

    # Purge any legacy non-English/Devanagari researched_destinations records caused by earlier unlocalized Nominatim queries
    try:
        await db["researched_destinations"].delete_many(
            {"name": {"$regex": r"[\u0900-\u097F]"}}
        )
    except PyMongoError:
        pass

    return {
        "expectedCollections": list(EXPECTED_COLLECTIONS),
        "createdCollections": created_collections,
        "indexesEnsured": index_counts,
    }
