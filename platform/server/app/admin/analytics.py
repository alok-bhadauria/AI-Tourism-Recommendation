"""Real-time MongoDB analytics aggregations for the IntelliWander Admin Operations Console."""

from datetime import datetime, timedelta, timezone
from typing import Any

from bson import ObjectId
from pymongo.asynchronous.database import AsyncDatabase


async def _daily_counts(
    db: AsyncDatabase[dict[str, Any]],
    collection: str,
    start_dt: datetime,
) -> dict[str, int]:
    """Count documents per UTC calendar day since start_dt."""
    cursor = await db[collection].aggregate(
        [
            {"$match": {"created_at": {"$gte": start_dt, "$type": "date"}}},
            {
                "$group": {
                    "_id": {"$dateToString": {"format": "%Y-%m-%d", "date": "$created_at"}},
                    "count": {"$sum": 1},
                }
            },
        ]
    )
    rows = await cursor.to_list(length=120)
    return {str(row["_id"]): int(row["count"]) for row in rows if row.get("_id")}


async def _grouped_counts(
    db: AsyncDatabase[dict[str, Any]],
    collection: str,
    field: str,
    limit: int = 12,
) -> dict[str, int]:
    """Return non-null value frequencies for a single document field."""
    cursor = await db[collection].aggregate(
        [
            {"$group": {"_id": f"${field}", "count": {"$sum": 1}}},
            {"$sort": {"count": -1}},
            {"$limit": limit},
        ]
    )
    rows = await cursor.to_list(length=limit)
    return {str(row["_id"] or "unspecified"): int(row["count"]) for row in rows}


async def build_admin_analytics(
    db: AsyncDatabase[dict[str, Any]],
    days: int = 30,
) -> dict[str, Any]:
    """Compute real analytics series and breakdowns directly from persisted MongoDB documents."""
    now = datetime.now(timezone.utc)
    end_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    start_dt = end_day - timedelta(days=days - 1)
    date_keys = [(start_dt + timedelta(days=offset)).strftime("%Y-%m-%d") for offset in range(days)]

    user_daily = await _daily_counts(db, "users", start_dt)
    baseline_users = await db["users"].count_documents(
        {
            "$or": [
                {"created_at": {"$lt": start_dt}},
                {"created_at": {"$exists": False}},
            ]
        }
    )

    trip_daily = await _daily_counts(db, "trips", start_dt)
    rec_daily = await _daily_counts(db, "recommendations", start_dt)

    running_users = int(baseline_users)
    user_growth: list[dict[str, Any]] = []
    ai_activity_series: list[dict[str, Any]] = []
    for day_key in date_keys:
        new_u = user_daily.get(day_key, 0)
        running_users += new_u
        user_growth.append(
            {
                "date": day_key,
                "newUsers": new_u,
                "cumulativeUsers": running_users,
            }
        )
        t_count = trip_daily.get(day_key, 0)
        r_count = rec_daily.get(day_key, 0)
        ai_activity_series.append(
            {
                "date": day_key,
                "trips": t_count,
                "recommendations": r_count,
                "total": t_count + r_count,
            }
        )

    role_counts = await _grouped_counts(db, "users", "role")
    active_count = await db["users"].count_documents({"is_active": {"$ne": False}})
    inactive_count = await db["users"].count_documents({"is_active": False})
    google_users = await db["users"].count_documents({"oauth_providers.0": {"$exists": True}})
    total_users = active_count + inactive_count
    password_only = max(0, total_users - google_users)

    # Top destinations combining real trips + recommendations
    trip_dest_agg = await (
        await db["trips"].aggregate([{"$group": {"_id": "$dest_id", "count": {"$sum": 1}}}])
    ).to_list(length=50)
    rec_dest_agg = await (
        await db["recommendations"].aggregate([{"$group": {"_id": "$dest_id", "count": {"$sum": 1}}}])
    ).to_list(length=50)

    dest_metrics: dict[str, dict[str, int]] = {}
    for row in trip_dest_agg:
        if row.get("_id"):
            key = str(row["_id"])
            dest_metrics.setdefault(key, {"trips": 0, "recommendations": 0})
            dest_metrics[key]["trips"] += int(row["count"])
    for row in rec_dest_agg:
        if row.get("_id"):
            key = str(row["_id"])
            dest_metrics.setdefault(key, {"trips": 0, "recommendations": 0})
            dest_metrics[key]["recommendations"] += int(row["count"])

    ranked_ids = sorted(
        dest_metrics.keys(),
        key=lambda k: dest_metrics[k]["trips"] + dest_metrics[k]["recommendations"],
        reverse=True,
    )[:8]
    oids = [ObjectId(k) for k in ranked_ids if ObjectId.is_valid(k)]

    dest_lookup: dict[str, dict[str, Any]] = {}
    if oids:
        for coll_name in ("destinations", "researched_destinations"):
            found = await db[coll_name].find(
                {"_id": {"$in": oids}},
                {"name": 1, "slug": 1, "country": 1, "region_type": 1},
            ).to_list(length=len(oids))
            for doc in found:
                dest_lookup[str(doc["_id"])] = doc

    top_destinations: list[dict[str, Any]] = []
    for k in ranked_ids:
        doc = dest_lookup.get(k)
        if not doc:
            continue
        metrics = dest_metrics[k]
        top_destinations.append(
            {
                "destId": k,
                "name": doc.get("name", "Unknown Destination"),
                "slug": doc.get("slug", ""),
                "country": doc.get("country", ""),
                "regionType": doc.get("region_type", "region"),
                "trips": metrics["trips"],
                "recommendations": metrics["recommendations"],
                "total": metrics["trips"] + metrics["recommendations"],
            }
        )

    region_breakdown = await _grouped_counts(db, "destinations", "region_type")
    budget_tiers = await _grouped_counts(db, "trips", "budget_tier")
    traveler_types = await _grouped_counts(db, "trips", "traveler_type")
    currencies = await _grouped_counts(db, "trips", "currency_code", limit=6)

    recent_trips = (
        await db["trips"]
        .find({}, {"title": 1, "status": 1, "budget_tier": 1, "traveler_type": 1, "created_at": 1})
        .sort("created_at", -1)
        .limit(6)
        .to_list(length=6)
    )
    recent_users = (
        await db["users"]
        .find({}, {"first_name": 1, "last_name": 1, "role": 1, "created_at": 1})
        .sort("created_at", -1)
        .limit(4)
        .to_list(length=4)
    )

    recent_activity: list[dict[str, Any]] = []
    for t in recent_trips:
        ts = t.get("created_at") or now
        recent_activity.append(
            {
                "type": "trip_created",
                "title": str(t.get("title") or "Planned Itinerary"),
                "subtitle": f"{t.get('traveler_type', 'traveler').replace('_', ' ')} · {t.get('budget_tier', 'moderate')} tier",
                "status": str(t.get("status") or "draft"),
                "timestamp": ts.isoformat() if isinstance(ts, datetime) else str(ts),
            }
        )
    for u in recent_users:
        ts = u.get("created_at") or now
        full_name = f"{u.get('first_name', '')} {u.get('last_name', '')}".strip() or "New Account"
        recent_activity.append(
            {
                "type": "user_joined",
                "title": full_name,
                "subtitle": f"Account role: {u.get('role', 'traveler')}",
                "status": str(u.get("role") or "traveler"),
                "timestamp": ts.isoformat() if isinstance(ts, datetime) else str(ts),
            }
        )

    recent_activity.sort(key=lambda item: item["timestamp"], reverse=True)

    return {
        "userGrowth": user_growth,
        "userBreakdown": {
            "byRole": role_counts,
            "byAuthProvider": {"password": password_only, "google": google_users},
            "activeCount": active_count,
            "inactiveCount": inactive_count,
        },
        "aiActivitySeries": ai_activity_series,
        "topDestinations": top_destinations,
        "regionBreakdown": region_breakdown,
        "preferenceDistributions": {
            "budgetTiers": budget_tiers,
            "travelerTypes": traveler_types,
            "currencies": currencies,
        },
        "recentActivity": recent_activity[:8],
    }
