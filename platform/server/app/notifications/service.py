"""Real derived notification engine grounded in the traveler's trips & itineraries."""

from datetime import datetime, timezone
from typing import Any

from pymongo.asynchronous.database import AsyncDatabase

from app.notifications.schemas import NotificationItem, NotificationsListResponse


async def build_user_notifications(
    user: dict[str, Any],
    db: AsyncDatabase[dict[str, Any]],
    *,
    include_dismissed: bool = False,
) -> NotificationsListResponse:
    dismissed_set = set(user.get("dismissed_notifications", []))
    now = datetime.now(timezone.utc)
    items: list[NotificationItem] = []

    cursor = (
        db["trips"].find({"user_id": user["_id"], "status": {"$ne": "archived"}}).sort("updated_at", -1).limit(25)
    )
    trips = await cursor.to_list(length=25)
    trip_ids = [t["_id"] for t in trips]

    itineraries_by_trip: dict[str, dict[str, Any]] = {}
    if trip_ids:
        itin_cursor = db["saved_itineraries"].find({"trip_id": {"$in": trip_ids}})
        async for doc in itin_cursor:
            itineraries_by_trip[str(doc["trip_id"])] = doc

    for trip in trips:
        tid = str(trip["_id"])
        title = trip.get("title", "Your Trip")
        updated_at = trip.get("updated_at") or now
        if trip.get("status") == "draft":
            nid = f"draft:{tid}"
            if include_dismissed or nid not in dismissed_set:
                items.append(
                    NotificationItem(
                        id=nid,
                        category="draft_trip",
                        severity="info",
                        title=f"Complete your draft trip: {title}",
                        message="Generate your Trip Knowledge Package to unlock day-wise routes, backpack prep, and budget checks.",
                        trip_id=tid,
                        action_path=f"/trips/{tid}",
                        dismissed=nid in dismissed_set,
                        created_at=updated_at,
                    )
                )

        start_dt = trip.get("start_date")
        if isinstance(start_dt, datetime):
            if start_dt.tzinfo is None:
                start_dt = start_dt.replace(tzinfo=timezone.utc)
            days_until = (start_dt - now).days
            if 0 <= days_until <= 14:
                nid = f"depart:{tid}"
                if include_dismissed or nid not in dismissed_set:
                    items.append(
                        NotificationItem(
                            id=nid,
                            category="upcoming_departure",
                            severity="action",
                            title=f"Departure in {days_until} day(s): {title}",
                            message="Review weather advisories, transport transfers, and essential documents before departure.",
                            trip_id=tid,
                            action_path=f"/trips/{tid}",
                            dismissed=nid in dismissed_set,
                            created_at=updated_at,
                        )
                    )

        pkg = itineraries_by_trip.get(tid)
        if pkg:
            if pkg.get("validation_status") == "adjusted_fallback":
                nid = f"budget:{tid}"
                if include_dismissed or nid not in dismissed_set:
                    items.append(
                        NotificationItem(
                            id=nid,
                            category="budget_advisory",
                            severity="warning",
                            title=f"Budget adjustment notice: {title}",
                            message="Validation Agent applied budget/fallback adjustments. Review assumptions in Budget Intelligence.",
                            trip_id=tid,
                            action_path=f"/trips/{tid}",
                            dismissed=nid in dismissed_set,
                            created_at=pkg.get("updated_at") or updated_at,
                        )
                    )

            bp = pkg.get("backpack", {})
            docs_list = list(bp.get("essential_documents") or bp.get("documents_permits_essentials") or [])
            unchecked = [d for d in docs_list if not d.get("checked", False)]
            if unchecked:
                nid = f"permits:{tid}"
                if include_dismissed or nid not in dismissed_set:
                    items.append(
                        NotificationItem(
                            id=nid,
                            category="permit_reminder",
                            severity="action",
                            title=f"{len(unchecked)} permit/document item(s) pending for {title}",
                            message="Confirm passports, visas, permits, and insurance items in your Backpack Checklist.",
                            trip_id=tid,
                            action_path=f"/trips/{tid}",
                            dismissed=nid in dismissed_set,
                            created_at=pkg.get("updated_at") or updated_at,
                        )
                    )

    unread_count = sum(1 for i in items if not i.dismissed)
    return NotificationsListResponse(items=items, unread_count=unread_count)
