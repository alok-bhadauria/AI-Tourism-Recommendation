"""Preference Agent logic (Gemini structured parse + deterministic NLP/regex extraction)."""

import re
from typing import Any

from app.core.currency import SUPPORTED_CURRENCIES
from app.integrations.openrouter import OpenRouterGateway, wrap_untrusted_text
from app.preferences.schemas import FollowUpQuestion, PreferenceParseResponse, PreferenceSchema

_KNOWN_INTEREST_KEYWORDS = {
    "trekking",
    "trek",
    "hiking",
    "hike",
    "mountains",
    "himalayas",
    "backpacking",
    "heritage",
    "history",
    "culture",
    "cuisine",
    "food",
    "beaches",
    "beach",
    "nature",
    "wildlife",
    "photography",
    "architecture",
    "wellness",
    "yoga",
    "adventure",
    "quiet",
    "offbeat",
    "road_trip",
    "eco",
    "city",
    "island",
    "temples",
    "museums",
    "markets",
}

_KNOWN_SEASONS = {
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
    "spring",
    "summer",
    "autumn",
    "fall",
    "winter",
    "monsoon",
    "dry_season",
}

_MONTH_ABBR = {
    "jan": "january",
    "feb": "february",
    "mar": "march",
    "apr": "april",
    "jun": "june",
    "jul": "july",
    "aug": "august",
    "sep": "september",
    "sept": "september",
    "oct": "october",
    "nov": "november",
    "dec": "december",
}

_NOISE_STOPWORDS = {
    "day", "days", "night", "nights", "plan", "planning", "trip", "trips", "itinerary",
    "journey", "tour", "tours", "tourism", "travel", "travels", "travelling", "traveling",
    "holiday", "holidays", "vacation", "package", "packages", "guide", "agency", "agencies",
    "agent", "operator", "operators", "getaway", "weekend",
    "visit", "visiting", "explore", "exploring", "want", "need", "going", "book", "booking",
    "looking", "best", "top", "good", "great", "nice", "find", "suggest", "recommend",
    "places", "place", "things", "stay", "please", "per", "person", "each", "only",
    "for", "with", "under", "below", "budget", "in", "on", "to", "from", "around", "near", "about",
    "and", "the", "a", "an", "of", "me", "my", "our", "we", "i",
    "solo", "couple", "family", "kids", "friends", "group", "senior", "seniors", "elderly",
    "adventure", "trek", "trekking", "backpack", "backpacking", "luxury", "first", "time",
    "moderate", "cheap", "relaxed", "balanced", "fast", "week", "weeks", "month", "adults", "people",
    "travelers", "travellers", "pax", "usd", "inr", "eur", "gbp", "npr",
    *_KNOWN_SEASONS,
    *_MONTH_ABBR.keys(),
    *_KNOWN_INTEREST_KEYWORDS,
}


def _clean_destination_candidate(raw: str | None) -> str | None:
    """Strip trailing/leading non-geographic intent nouns (e.g. 'Assam Travel' -> 'Assam')."""
    if not raw:
        return None
    text = re.sub(r"\s+", " ", raw.strip(" ,.!?;:\"'"))
    if not text:
        return None
    words = text.split()
    while words and words[0].lower() in _NOISE_STOPWORDS:
        words.pop(0)
    while words and words[-1].lower() in _NOISE_STOPWORDS:
        words.pop()
    if not words:
        return None
    cleaned = " ".join(words)
    if len(cleaned) < 2:
        return None
    # Preserve original capitalization if mixed-case, otherwise Title Case lowercase places
    return cleaned.title() if cleaned.islower() else cleaned


def _extract_target_destination(query_text: str, origin: str | None) -> str | None:
    masked = query_text
    if origin:
        masked = re.sub(re.escape(origin), " ", masked, flags=re.IGNORECASE)

    # 1. Explicit directional phrase (case-insensitive): "trip to rishikesh", "visit Jaipur", "explore Assam"
    explicit = re.search(
        r"(?:\b(?:trip|plan|travel|tour|holiday|vacation|going)\s+(?:to|in|for|around)|"
        r"\b(?:to|visit(?:ing)?|explore|exploring|plan\s+(?:in|for|to)))\s+"
        r"([a-zA-Z][a-zA-Z\s\-]{1,42}?)"
        r"(?=\s+(?:in|for|under|with|from|during|on|avoid|and|by|within|travel|trip|tour|itinerary|plan|for)\b|,|\.|$)",
        masked,
        flags=re.IGNORECASE,
    )
    if explicit:
        cand = _clean_destination_candidate(explicit.group(1))
        if cand and (not origin or cand.lower() != origin.lower()):
            return cand

    # 2. Capitalized place phrases (stripping leading/trailing travel stopwords like "Assam Travel" -> "Assam")
    cap_chunks = re.findall(r"\b([A-Z][a-zA-Z]{2,}(?:\s+[A-Z][a-zA-Z]{2,})*)\b", masked)
    for chunk in cap_chunks:
        cand = _clean_destination_candidate(chunk)
        if cand and len(cand) >= 3 and (not origin or cand.lower() != origin.lower()):
            return cand

    # 3. Any remaining non-stopword geographic phrase e.g. "lucknow travel", "5 day manali trip under 15000"
    stripped = re.sub(
        r"\b\d{1,7}(?:,\d{3})*\s*[-\s]?(?:days?|nights?|weeks?|people|adults|pax|usd|inr|eur|gbp|npr|rs)?\b",
        " ",
        masked.lower(),
    )
    tokens = [t for t in re.findall(r"[a-z]{2,}", stripped) if t not in _NOISE_STOPWORDS]
    if 1 <= len(tokens) <= 4:
        return " ".join(t.title() for t in tokens[:3])

    return None


def _detect_traveler_type_and_group(lower: str) -> tuple[str, int]:
    group_size = 1
    grp_match = re.search(
        r"\b(?:(\d{1,2})\s*(?:people|persons|adults|travelers|travellers|pax|members)|(?:family|group|party)\s+of\s+(\d{1,2}))\b",
        lower,
    )
    if grp_match:
        raw_num = grp_match.group(1) or grp_match.group(2)
        group_size = min(20, max(1, int(raw_num)))

    if any(w in lower for w in ("senior", "elderly", "parents", "wheelchair", "gentle pace")):
        return "senior", max(group_size, 2 if "parents" in lower else group_size)
    if any(w in lower for w in ("family", "kids", "children", "child")):
        return "family", max(group_size, 3)
    if any(w in lower for w in ("couple", "honeymoon", "romantic", "partner", "two of us")):
        return "couple", max(group_size, 2)
    if any(w in lower for w in ("friends", "group", "bachelor", "squad")):
        return "friends_group", max(group_size, 4)
    if any(w in lower for w in ("trek", "summit", "base camp", "pass", "mountaineer")):
        return "trekker", group_size
    if any(w in lower for w in ("first time", "first-time", "beginner")):
        return "first_time", group_size
    if any(w in lower for w in ("luxury", "5-star", "boutique", "resort")):
        return "luxury", group_size
    if any(w in lower for w in ("adventure", "rafting", "expedition", "paragliding")):
        return "adventure", group_size
    if any(w in lower for w in ("student", "college", "dorm", "hostel", "backpacker")):
        return "solo_backpacker", group_size
    if any(w in lower for w in ("budget", "cheap", "shoestring")):
        return "budget", group_size
    return "solo_backpacker", group_size


def deterministic_parse_preferences(query_text: str) -> tuple[PreferenceSchema, str | None]:
    """Deterministic regex/keyword fallback parsing NL travel requests cleanly."""
    lower = query_text.lower()

    # Days extraction e.g. "14 days", "5-day", "1 week"
    duration_days = 5
    day_match = re.search(r"\b(\d{1,2})\s*[-\s]?days?\b", lower)
    if day_match:
        duration_days = min(30, max(1, int(day_match.group(1))))
    elif "week" in lower:
        wk = re.search(r"\b(\d)\s*weeks?\b", lower)
        duration_days = min(30, int(wk.group(1)) * 7) if wk else 7

    # Budget & currency extraction
    currency_code = "USD"
    max_budget: float | None = None
    if "₹" in query_text or "inr" in lower or "rs" in lower or "rupee" in lower:
        currency_code = "INR"
    elif "€" in query_text or "eur" in lower:
        currency_code = "EUR"
    elif "£" in query_text or "gbp" in lower:
        currency_code = "GBP"
    elif "npr" in lower:
        currency_code = "NPR"

    traveler_type, group_size = _detect_traveler_type_and_group(lower)

    budget_match = re.search(
        r"(?:under|budget|below|max|within|\$|₹|€|£)\s*([0-9][0-9,]{2,7})(\s*(?:per\s*person|/\s*person|\beach\b|\bpp\b))?",
        lower,
    )
    if budget_match:
        raw_amt = float(budget_match.group(1).replace(",", ""))
        is_per_person = bool(budget_match.group(2))
        max_budget = round(raw_amt * (group_size if is_per_person else 1), 2)

    budget_tier = "moderate"
    if any(w in lower for w in ("backpack", "budget", "cheap", "hostel", "dorm", "shoestring", "student", "college")):
        budget_tier = "budget"
    elif any(w in lower for w in ("luxury", "5-star", "resort", "boutique")):
        budget_tier = "luxury"
    elif any(w in lower for w in ("comfort", "comfortable", "3-star", "mid-range")):
        budget_tier = "comfort"

    travel_style = "balanced"
    if traveler_type in ("senior", "family") or any(w in lower for w in ("quiet", "slow", "relaxed", "peaceful")):
        travel_style = "relaxed"
    elif any(w in lower for w in ("packed", "fast", "intense", "summit")):
        travel_style = "fast_paced"

    # Transport hints (budget/student defaults prioritize overland rail & road, never assuming flights)
    transport_modes: list[str] = []
    if any(w in lower for w in ("flight", "fly", "air")):
        transport_modes.append("air")
    if any(w in lower for w in ("train", "rail", "metro")):
        transport_modes.append("train")
    if any(w in lower for w in ("drive", "road", "car", "bus", "jeep", "cab")):
        transport_modes.append("road")
    if any(w in lower for w in ("walk", "walking", "stroll")):
        transport_modes.append("walking")
    if any(w in lower for w in ("trek", "hike", "trail")):
        transport_modes.append("hiking_trail")
    if not transport_modes:
        if budget_tier == "budget" or traveler_type in ("budget", "solo_backpacker"):
            transport_modes = ["train", "road", "walking"]
        else:
            transport_modes = ["air", "train", "road", "walking"]

    # Accessibility hints
    accessibility_needs: list[str] = []
    if any(w in lower for w in ("wheelchair", "step-free", "accessible", "mobility", "senior", "knee")):
        accessibility_needs.append("low_stair_access")
    if "vegetarian" in lower or "vegan" in lower:
        accessibility_needs.append("vegetarian_friendly")

    # Exclusions extraction ("avoiding nightlife", "no crowds")
    exclusions: list[str] = []
    avoid_match = re.search(
        r"(?:avoid|avoiding|no|without|exclude)\s+([a-z0-9,\s]+?)(?:\.|,|in\s|under\s|for\s|$)", lower
    )
    if avoid_match:
        raw_avoid = avoid_match.group(1)
        for token in re.split(r"\s+and\s+|,", raw_avoid):
            cleaned = token.strip().replace(" ", "_")
            if cleaned and len(cleaned) <= 30:
                exclusions.append(cleaned)

    # Interests & seasons (full names + abbreviations like "Jan")
    tokens = set(re.findall(r"[a-z_]+", lower))
    interests = sorted(t for t in _KNOWN_INTEREST_KEYWORDS if t in tokens)
    if "trek" in interests and "trekking" not in interests:
        interests.append("trekking")
    if "hike" in interests and "hiking" not in interests:
        interests.append("hiking")

    seasons_found = {s for s in _KNOWN_SEASONS if s in tokens}
    for abbr, full_m in _MONTH_ABBR.items():
        if abbr in tokens:
            seasons_found.add(full_m)
    seasons = sorted("autumn" if s == "fall" else s for s in seasons_found)

    # Origin hint e.g. "from Mumbai"
    origin_match = re.search(r"\bfrom\s+([A-Z][a-zA-Z\s,]{2,35}?)(?:\s+to|\s+planning|\s+for|\.|,|$)", query_text)
    origin = origin_match.group(1).strip() if origin_match else None

    target_destination = _extract_target_destination(query_text, origin)

    if currency_code not in SUPPORTED_CURRENCIES:
        currency_code = "USD"

    return (
        PreferenceSchema(
            interests=interests,
            exclusions=exclusions,
            budget_tier=budget_tier,
            max_budget=max_budget,
            currency_code=currency_code,
            default_duration_days=duration_days,
            preferred_seasons=seasons,
            travel_style=travel_style,
            traveler_type=traveler_type,
            group_size=group_size,
            transport_modes=transport_modes,
            accessibility_needs=accessibility_needs,
            target_destination=target_destination,
            home_origin=origin,
        ),
        origin,
    )


def detect_missing_planning_fields(
    prefs: PreferenceSchema,
    *,
    query_text: str = "",
) -> tuple[list[str], list[FollowUpQuestion]]:
    """Identify unspecified planning constraints and generate helpful non-blocking questions."""
    missing: list[str] = []
    questions: list[FollowUpQuestion] = []
    lower = query_text.lower()

    if not prefs.home_origin:
        missing.append("homeOrigin")
        questions.append(
            FollowUpQuestion(
                field="homeOrigin",
                question="Where are you departing from?",
                reason="Used to compute realistic long-haul air/rail legs and origin-to-hub route costs.",
                input_type="text",
                suggested_options=["Delhi", "Mumbai", "Bengaluru", "London", "New York"],
            )
        )

    if not prefs.preferred_seasons:
        missing.append("preferredSeasons")
        questions.append(
            FollowUpQuestion(
                field="preferredSeasons",
                question="Which month or season are you planning to travel?",
                reason="Adjusts weather forecasts, packing layers, and seasonal crowds.",
                input_type="select",
                suggested_options=["january", "march", "may", "october", "december"],
            )
        )

    if prefs.max_budget is None:
        missing.append("maxBudget")
        questions.append(
            FollowUpQuestion(
                field="maxBudget",
                question=f"What is your target total budget ceiling ({prefs.currency_code})?",
                reason="Ensures stay tier, transport mode, and daily activity costs stay inside your target.",
                input_type="number",
                suggested_options=["500", "1200", "2500", "50000"],
            )
        )

    has_explicit_profile = any(
        k in lower
        for k in (
            "solo", "couple", "family", "kids", "friends", "senior", "elderly",
            "trekker", "luxury", "budget", "first time", "adventure",
        )
    )
    if not has_explicit_profile:
        missing.append("travelerType")
        questions.append(
            FollowUpQuestion(
                field="travelerType",
                question="Who is traveling (traveler profile)?",
                reason="Shapes daily walking pace, hotel type, family/senior comfort, and packing items.",
                input_type="select",
                suggested_options=["solo_backpacker", "couple", "family", "friends_group", "senior", "luxury"],
            )
        )

    return missing, questions


async def parse_natural_language_preferences(
    query_text: str,
    gateway: OpenRouterGateway,
) -> PreferenceParseResponse:
    """Invoke Gemini JSON parse via OpenRouter cleanly, falling back to regex rules on outage."""
    det_prefs, det_origin = deterministic_parse_preferences(query_text)
    system_prompt = (
        "Extract structured travel preferences from the traveler's query into JSON matching keys: "
        "targetDestination (city/region/country string or null), "
        "interests (list of lowercase tags), exclusions (list of lowercase avoided items), "
        "budgetTier ('budget'|'moderate'|'comfort'|'luxury'), maxBudget (number or null), "
        "currencyCode (3-letter ISO code e.g. USD/INR/EUR), defaultDurationDays (int 1..30), "
        "preferredSeasons (list of lowercase months/seasons), travelStyle ('relaxed'|'balanced'|'fast_paced'), "
        "travelerType ('solo_backpacker'|'couple'|'family'|'friends_group'|'adventure'|'trekker'|'budget'|'luxury'|'senior'|'first_time'), "
        "groupSize (int >= 1), transportModes (subset of ['air','train','road','walking','hiking_trail']), "
        "accessibilityNeeds (list of strings), homeOrigin (string or null)."
    )
    user_prompt = wrap_untrusted_text("TRAVELER_QUERY", query_text, max_chars=1000)

    llm_parsed = await gateway.generate_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        response_model=PreferenceSchema,
        temperature=0.1,
        max_tokens=600,
    )
    if llm_parsed is not None:
        llm_parsed.target_destination = _clean_destination_candidate(llm_parsed.target_destination)
        # Preserve regex-extracted target destination or group size if LLM left them empty
        if not llm_parsed.target_destination and det_prefs.target_destination:
            llm_parsed.target_destination = det_prefs.target_destination
        if not llm_parsed.home_origin and det_origin:
            llm_parsed.home_origin = det_origin
        missing, questions = detect_missing_planning_fields(llm_parsed, query_text=query_text)
        return PreferenceParseResponse(
            preferences=llm_parsed,
            parse_mode="llm_structured",
            extracted_origin=llm_parsed.home_origin,
            extracted_destination=llm_parsed.target_destination,
            missing_fields=missing,
            follow_up_questions=questions,
        )

    missing, questions = detect_missing_planning_fields(det_prefs, query_text=query_text)
    return PreferenceParseResponse(
        preferences=det_prefs,
        parse_mode="regex_fallback",
        extracted_origin=det_origin,
        extracted_destination=det_prefs.target_destination,
        missing_fields=missing,
        follow_up_questions=questions,
    )


def merge_preferences(
    saved: dict[str, Any] | None,
    parsed: PreferenceSchema | None,
    overrides: dict[str, Any] | None = None,
) -> PreferenceSchema:
    """Merge saved user preferences + NL parsed intent + explicit UI filters cleanly."""
    base: dict[str, Any] = {}
    if saved:
        base.update(
            {
                "interests": saved.get("interests", []),
                "exclusions": saved.get("exclusions", []),
                "budget_tier": saved.get("budget_tier", "moderate"),
                "max_budget": saved.get("max_budget"),
                "currency_code": saved.get("currency_code", "USD"),
                "default_duration_days": saved.get("default_duration_days", 5),
                "preferred_seasons": saved.get("preferred_seasons", []),
                "travel_style": saved.get("travel_style", "balanced"),
                "traveler_type": saved.get("traveler_type", "solo_backpacker"),
                "group_size": saved.get("group_size", 1),
                "transport_modes": saved.get("transport_modes", ["air", "train", "road", "walking"]),
                "accessibility_needs": saved.get("accessibility_needs", []),
            }
        )
    if parsed:
        pdata = parsed.model_dump(by_alias=False)
        for k, v in pdata.items():
            if k in ("interests", "exclusions", "preferred_seasons", "accessibility_needs"):
                base[k] = sorted({*(base.get(k, []) or []), *(v or [])})
            elif v is not None:
                base[k] = v
    if overrides:
        for k, v in overrides.items():
            if v is not None:
                base[k] = v
    return PreferenceSchema(**base)
