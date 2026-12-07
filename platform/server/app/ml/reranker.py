"""Modular neural re-ranking protocol (TensorFlow remains optional; no trained MVP weights exist)."""

import logging
from typing import Any, Protocol

logger = logging.getLogger(__name__)


class RerankerProtocol(Protocol):
    """Contract for optional ML/DL secondary score adjustments."""

    name: str
    is_active: bool

    def adjust_score(
        self,
        *,
        base_score: float,
        destination: dict[str, Any],
        preferences: dict[str, Any],
    ) -> float: ...


class NoOpReranker:
    """Default deterministic pass-through when optional neural model is disabled or untrained."""

    name = "noop_baseline"
    is_active = False

    def adjust_score(
        self,
        *,
        base_score: float,
        destination: dict[str, Any],
        preferences: dict[str, Any],
    ) -> float:
        return base_score


def load_reranker(*, enable_tf: bool = False) -> RerankerProtocol:
    """Safely resolve optional TensorFlow re-ranker without importing TF unless explicitly enabled."""
    if not enable_tf:
        return NoOpReranker()
    try:
        import importlib

        importlib.import_module("tensorflow")
        logger.info(
            "TensorFlow package detected, but no trained collaborative checkpoint is configured; using NoOpReranker."
        )
    except ImportError:
        logger.info("Optional TensorFlow extension not installed; using NoOpReranker.")
    return NoOpReranker()
