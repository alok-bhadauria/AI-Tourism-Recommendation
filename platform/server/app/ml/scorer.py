"""Deterministic Scikit-learn TF-IDF + multi-constraint hybrid recommendation engine."""

from dataclasses import dataclass
from threading import Lock
from typing import Any

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from app.core.currency import convert_amount, normalize_currency
from app.ml.reranker import RerankerProtocol


@dataclass(frozen=True)
class ScoringWeights:
    interest: float = 0.40
    budget: float = 0.25
    season: float = 0.20
    duration: float = 0.15


def _destination_corpus_text(dest: dict[str, Any]) -> str:
    parts = [
        dest.get("name", ""),
        dest.get("country", ""),
        dest.get("region_type", ""),
        dest.get("difficulty_level", ""),
        dest.get("summary", ""),
        " ".join(dest.get("tags", [])),
        " ".join(dest.get("terrain_tags", [])),
        " ".join(dest.get("best_seasons", [])),
    ]
    return " ".join(p for p in parts if p).lower()


def _violates_exclusions(dest: dict[str, Any], exclusions: list[str]) -> bool:
    if not exclusions:
        return False
    tags = {t.lower() for t in dest.get("tags", []) + dest.get("terrain_tags", [])}
    summary = dest.get("summary", "").lower()
    difficulty = dest.get("difficulty_level", "").lower()

    for raw_excl in exclusions:
        excl = raw_excl.strip().lower()
        if not excl:
            continue
        if excl in tags or excl == difficulty:
            return True
        if excl in ("strenuous", "extreme_trek", "high_altitude") and difficulty == "strenuous":
            return True
        if f" {excl} " in f" {summary} ":
            return True
    return False


def _score_budget(
    dest: dict[str, Any],
    *,
    budget_tier: str,
    max_budget: float | None,
    currency_code: str,
    duration_days: int,
) -> tuple[float, float, str]:
    costs = dest.get("baseline_daily_costs", {})
    src_currency = normalize_currency(costs.get("currency_code"), "USD")
    raw_budget = float(costs.get("budget") or 24.0)
    raw_moderate = float(costs.get("moderate") or raw_budget * 1.9)
    raw_luxury = float(costs.get("luxury") or raw_moderate * 2.2)
    if budget_tier == "comfort":
        daily_base = float(costs.get("comfort") or ((raw_moderate + raw_luxury) * 0.48))
    elif budget_tier == "budget":
        daily_base = raw_budget
    elif budget_tier == "luxury":
        daily_base = raw_luxury
    else:
        daily_base = raw_moderate
    converted_daily = convert_amount(daily_base, src_currency, currency_code).amount
    est_ground_total = round(converted_daily * duration_days, 2)

    if max_budget is None or max_budget <= 0:
        tier_bonus = 0.9 if budget_tier in ("budget", "moderate") else 0.85
        return tier_bonus, est_ground_total, f"~{converted_daily:.0f} {currency_code}/day ({budget_tier} tier)"

    ratio = est_ground_total / max_budget
    if ratio <= 0.85:
        score = 1.0
    elif ratio <= 1.0:
        score = 0.85
    elif ratio <= 1.25:
        score = max(0.3, 0.85 - (ratio - 1.0) * 2.0)
    else:
        score = max(0.05, 0.3 / ratio)
    return (
        round(score, 4),
        est_ground_total,
        (f"Est. ground {est_ground_total:.0f} {currency_code} vs budget cap {max_budget:.0f} {currency_code}"),
    )


def _score_season(dest: dict[str, Any], preferred_seasons: list[str]) -> float:
    best = {s.lower() for s in dest.get("best_seasons", [])}
    if not preferred_seasons or not best:
        return 0.75
    wanted = {s.strip().lower() for s in preferred_seasons if s.strip()}
    if not wanted:
        return 0.75
    overlap = len(wanted & best)
    if overlap > 0:
        return 1.0
    return 0.35


def _score_duration(
    dest: dict[str, Any],
    duration_days: int,
    travel_style: str,
    traveler_type: str = "solo_backpacker",
) -> float:
    rec_range = dest.get("recommended_days_range", {"min": 2, "max": 7})
    min_d = int(rec_range.get("min", 2))
    max_d = int(rec_range.get("max", 10))
    if min_d <= duration_days <= max_d:
        base = 1.0
    elif duration_days < min_d:
        gap = min_d - duration_days
        base = max(0.15, 1.0 - (gap * 0.18))
    else:
        gap = duration_days - max_d
        base = max(0.4, 1.0 - (gap * 0.08))

    difficulty = dest.get("difficulty_level", "moderate")
    region_type = dest.get("region_type", "region")
    max_elev = int(dest.get("elevation_range_m", {}).get("max", 0) or 0)

    if travel_style == "relaxed" and difficulty == "strenuous":
        base *= 0.8
    if traveler_type in ("senior", "family"):
        if difficulty == "strenuous" or max_elev > 3800:
            base *= 0.65
        elif difficulty in ("easy", "moderate"):
            base = min(1.0, base * 1.08)
    elif traveler_type in ("trekker", "adventure") and (region_type == "trek_corridor" or difficulty in ("challenging", "strenuous")):
        base = min(1.0, base * 1.1)
    elif traveler_type == "first_time" and difficulty in ("easy", "moderate"):
        base = min(1.0, base * 1.05)

    return round(min(1.0, base), 4)


class HybridRecommendationEngine:
    """Thread-safe Scikit-learn TF-IDF + constraint scorer over the live destination catalog."""

    def __init__(self, weights: ScoringWeights, reranker: RerankerProtocol) -> None:
        self.weights = weights
        self.reranker = reranker
        self._lock = Lock()
        self._vectorizer: TfidfVectorizer | None = None
        self._matrix: Any = None
        self._destinations: list[dict[str, Any]] = []

    def fit_catalog(self, destinations: list[dict[str, Any]]) -> None:
        with self._lock:
            self._destinations = list(destinations)
            if not destinations:
                self._vectorizer = None
                self._matrix = None
                return
            corpus = [_destination_corpus_text(d) for d in destinations]
            vectorizer = TfidfVectorizer(ngram_range=(1, 2), stop_words="english", min_df=1)
            matrix = vectorizer.fit_transform(corpus)
            self._vectorizer = vectorizer
            self._matrix = matrix

    def rank(
        self,
        *,
        query_text: str | None,
        interests: list[str],
        exclusions: list[str],
        budget_tier: str,
        max_budget: float | None,
        currency_code: str,
        duration_days: int,
        preferred_seasons: list[str],
        travel_style: str,
        traveler_type: str = "solo_backpacker",
        target_destination: str | None = None,
        limit: int = 8,
    ) -> dict[str, Any]:
        with self._lock:
            destinations = list(self._destinations)
            vectorizer = self._vectorizer
            matrix = self._matrix

        if not destinations:
            return {"results": [], "relaxedConstraintsApplied": False}

        # Filter hard exclusions first
        eligible_indices = [
            idx for idx, dest in enumerate(destinations) if not _violates_exclusions(dest, exclusions)
        ]
        relaxed = False
        if not eligible_indices:
            # Relax exclusions only if literally zero candidates remain
            eligible_indices = list(range(len(destinations)))
            relaxed = True

        user_query = (
            " ".join([query_text or "", " ".join(interests), " ".join(preferred_seasons), travel_style])
            .strip()
            .lower()
        )

        if vectorizer is not None and matrix is not None and user_query:
            q_vec = vectorizer.transform([user_query])
            sims = cosine_similarity(q_vec, matrix).flatten()
        else:
            sims = np.full(len(destinations), 0.5)

        interest_set = {i.strip().lower() for i in interests if i.strip()}
        scored: list[dict[str, Any]] = []
        for idx in eligible_indices:
            dest = destinations[idx]
            dest_tags = {t.lower() for t in dest.get("tags", [])}
            tag_overlap = len(interest_set & dest_tags) / max(1, len(interest_set)) if interest_set else 0.5
            interest_score = round(min(1.0, float(sims[idx]) * 0.65 + tag_overlap * 0.35), 4)

            budget_score, est_ground_total, budget_note = _score_budget(
                dest,
                budget_tier=budget_tier,
                max_budget=max_budget,
                currency_code=currency_code,
                duration_days=duration_days,
            )
            season_score = round(_score_season(dest, preferred_seasons), 4)
            duration_score = _score_duration(dest, duration_days, travel_style, traveler_type=traveler_type)

            composite = (
                self.weights.interest * interest_score
                + self.weights.budget * budget_score
                + self.weights.season * season_score
                + self.weights.duration * duration_score
            )
            if target_destination and target_destination.strip().lower() in dest.get("name", "").lower():
                composite = max(composite, 0.92)
            composite = self.reranker.adjust_score(
                base_score=composite,
                destination=dest,
                preferences={"interests": interests, "budget_tier": budget_tier},
            )
            total_score = round(min(1.0, max(0.0, composite)), 4)

            matched_tags = sorted(interest_set & dest_tags)
            reasons: list[str] = []
            if target_destination and target_destination.strip().lower() in dest.get("name", "").lower():
                reasons.append(f"Direct match for '{target_destination}'")
            if matched_tags:
                reasons.append(f"Matches interests: {', '.join(matched_tags)}")
            elif query_text:
                reasons.append("Semantic match to trip description")
            reasons.append(budget_note)
            if season_score >= 0.9:
                reasons.append("Ideal seasonal window")
            if duration_score >= 0.9:
                reasons.append(f"Fits {duration_days}-day {traveler_type.replace('_', ' ')} pace")

            scored.append(
                {
                    "destination": dest,
                    "mlSimilarityScore": interest_score,
                    "constraintScore": round((budget_score + duration_score) / 2.0, 4),
                    "contextScore": season_score,
                    "totalScore": total_score,
                    "estimatedGroundTotal": est_ground_total,
                    "currencyCode": currency_code,
                    "scoreBreakdown": {
                        "interestAlignment": interest_score,
                        "budgetCompatibility": budget_score,
                        "seasonalityFit": season_score,
                        "durationPaceFit": duration_score,
                    },
                    "deterministicRationale": "; ".join(reasons) + ".",
                }
            )

        scored.sort(key=lambda r: (r["totalScore"], r["destination"].get("popularity_score", 0.5)), reverse=True)
        return {
            "results": scored[:limit],
            "relaxedConstraintsApplied": relaxed,
        }
