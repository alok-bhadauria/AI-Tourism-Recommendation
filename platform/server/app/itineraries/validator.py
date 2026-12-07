"""100% deterministic Validation Agent verifier and cost-pruning fallback."""

from typing import Any

from app.itineraries.builders import recalculate_budget_totals


def validate_trip_package(
    *,
    package: dict[str, Any],
    duration_days: int,
    budget_limit: float | None,
    exclusions: list[str],
) -> tuple[bool, list[dict[str, str]], list[str]]:
    """Verify structural, exclusion, geospatial, epistemic, and budget invariants deterministically."""
    violations: list[dict[str, str]] = []
    warnings: list[str] = []

    day_plans = package.get("day_plans", [])
    if len(day_plans) != duration_days:
        violations.append(
            {
                "code": "VALID_DAY_COUNT",
                "message": f"Expected {duration_days} day plans, got {len(day_plans)}.",
            }
        )

    excl_tokens = {e.strip().lower() for e in exclusions if e.strip()}
    for day in day_plans:
        coords = day.get("coords")
        if not isinstance(coords, (list, tuple)) or len(coords) != 2:
            violations.append(
                {"code": "VALID_COORDS", "message": f"Invalid coords on day {day.get('dayNumber')}."}
            )
        else:
            lon, lat = float(coords[0]), float(coords[1])
            if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
                violations.append({"code": "VALID_COORDS", "message": "Out-of-bounds GeoJSON coordinates."})

        for act in day.get("activities", []):
            haystack = f"{act.get('title', '')} {act.get('category', '')} {act.get('notes', '')}".lower()
            for token in excl_tokens:
                if token in haystack:
                    violations.append(
                        {
                            "code": "VALID_EXCLUSION_VIOLATION",
                            "message": f"Activity '{act.get('title')}' conflicts with user exclusion '{token}'.",
                        }
                    )

    budget = recalculate_budget_totals(
        package.get("budget", {}),
        budget_limit=budget_limit,
        duration_days=duration_days,
    )
    package["budget"] = budget
    if budget.get("optimizations_applied"):
        warnings.append(
            "Budget optimizations applied: " + "; ".join(budget["optimizations_applied"]) + "."
        )
    if budget_limit and budget["grand_total"] > float(budget_limit):
        violations.append(
            {
                "code": "VALID_BUDGET_CONFLICT",
                "message": (
                    f"Estimated grand total ({budget['grand_total']} {budget.get('currency_code')}) "
                    f"exceeds budget limit ({budget_limit}). Shortfall: {budget.get('shortfall_amount')}."
                ),
            }
        )

    coverage_notice = package.get("local_pois_summary", {}).get("coverageNotice")
    if coverage_notice:
        warnings.append(coverage_notice)

    return len(violations) == 0, violations, warnings


def apply_deterministic_fallback_repairs(
    *,
    package: dict[str, Any],
    budget_limit: float | None,
    exclusions: list[str],
    duration_days: int | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """Strip excluded activities and trim discretionary costs when LLM repair cycles still exceed caps."""
    warnings = list(package.get("validation_warnings", []))
    excl_tokens = {e.strip().lower() for e in exclusions if e.strip()}

    # 1. Scrub any remaining excluded activity mentions deterministically
    for day in package.get("day_plans", []):
        cleaned_acts = []
        for act in day.get("activities", []):
            haystack = f"{act.get('title', '')} {act.get('category', '')}".lower()
            if any(token in haystack for token in excl_tokens):
                cleaned_acts.append(
                    {
                        **act,
                        "title": f"Quiet Independent Walk in {day.get('endPoint', 'Town')}",
                        "category": "nature",
                        "estimatedCost": 0.0,
                        "notes": "Replaced automatically by Validation Agent to enforce exclusion rules.",
                    }
                )
            else:
                cleaned_acts.append(act)
        day["activities"] = cleaned_acts

    eff_days = duration_days or len(package.get("day_plans", [])) or 5
    # 2. Trim optional paid activities / non-verified flight/gear if budget cap exceeded
    budget = recalculate_budget_totals(
        package.get("budget", {}),
        budget_limit=budget_limit,
        duration_days=eff_days,
    )
    if budget_limit and budget["grand_total"] > float(budget_limit):
        for day in package.get("day_plans", []):
            for act in day.get("activities", []):
                act["estimatedCost"] = 0.0
        cats = budget.get("categories", {})
        opts = list(budget.get("optimizations_applied") or [])
        # Drop unverified airfare to shift user toward overland rail/bus if still over cap
        for item in cats.get("airfare", []):
            if item.get("epistemic_status") != "verified" and float(item.get("amount", 0.0)) > 0:
                item["amount"] = 0.0
                item["note"] = "Removed airfare estimate during budget cap optimization; use train/bus."
                opts.append("Replaced assumed airfare with rail/bus option")
        for cat_key in ("activities_attractions", "permits_activities", "equipment_misc"):
            for item in cats.get(cat_key, []):
                if item.get("epistemic_status") != "verified":
                    item["amount"] = round(float(item.get("amount", 0.0)) * 0.4, 2)
                    item["note"] = "Trimmed discretionary activity/gear estimate during budget cap optimization."
        for item in cats.get("accommodation", []):
            if item.get("epistemic_status") != "verified":
                item["amount"] = round(float(item.get("amount", 0.0)) * 0.72, 2)
                item["note"] = "Switched to shared dormitory / budget homestay baseline to respect cap."
        budget["optimizations_applied"] = list(dict.fromkeys(opts))
        budget = recalculate_budget_totals(budget, budget_limit=budget_limit, duration_days=eff_days)
        if budget["grand_total"] > float(budget_limit):
            alt_text = " ".join(budget.get("alternatives", [])[:2])
            warnings.append(
                f"Target budget {budget_limit} {budget.get('currency_code')} cannot cover baseline minimum stay, transit & permits "
                f"({budget['grand_total']} {budget.get('currency_code')}; shortfall {budget.get('shortfall_amount')}). "
                f"Suggested alternatives: {alt_text}"
            )
        else:
            warnings.append("Stay/transit/activity assumptions were shifted to hostel/overland options to respect your budget cap.")

    package["budget"] = budget
    package["validation_status"] = "adjusted_fallback"
    package["validation_warnings"] = list(dict.fromkeys(warnings))
    return package, package["validation_warnings"]
