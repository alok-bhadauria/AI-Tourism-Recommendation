"""Structured logging configuration with automatic secret and PII redaction."""

import json
import logging
import re
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler

from app.core.config import REPO_ROOT

_REDACTION_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    # MongoDB URIs with credentials
    (re.compile(r"(mongodb(?:\+srv)?://)([^:\s]+):([^@\s]+)@", re.IGNORECASE), r"\1***:***@"),
    # Bearer & JWT tokens
    (
        re.compile(r"(Bearer\s+)[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+", re.IGNORECASE),
        r"\1[REDACTED_JWT]",
    ),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"), "[REDACTED_JWT]"),
    # OpenRouter / common API keys
    (re.compile(r"\bsk-or-v1-[A-Za-z0-9_-]{12,}\b"), "[REDACTED_OPENROUTER_KEY]"),
    # Key=value or JSON-style credential leaks
    (
        re.compile(
            r"(?i)(\"?(?:password|password_hash|secret|jwt_secret_key|client_secret|api_key|authorization|cookie|set-cookie)\"?\s*[:=]\s*\"?)([^\"&\s,;]+)"
        ),
        r"\1[REDACTED]",
    ),
]


def redact_text(text: str) -> str:
    """Scrub sensitive credential and token patterns from a log message."""
    sanitized = text
    for pattern, replacement in _REDACTION_PATTERNS:
        sanitized = pattern.sub(replacement, sanitized)
    return sanitized


class SecretRedactionFilter(logging.Filter):
    """Filter attached to handlers so no secret material persists to console or disk logs."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_text(record.msg)
        if record.args:
            record.args = tuple(redact_text(a) if isinstance(a, str) else a for a in record.args)
        return True


class JsonFormatter(logging.Formatter):
    """Compact structured JSON log formatter."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": redact_text(record.getMessage()),
        }
        if hasattr(record, "request_id"):
            payload["requestId"] = record.request_id
        if record.exc_info:
            payload["exc"] = redact_text(self.formatException(record.exc_info))
        return json.dumps(payload, ensure_ascii=False)


def configure_logging(level: str = "INFO") -> None:
    """Initialize root logger handlers cleanly without duplicating handlers on reload."""
    root_logger = logging.getLogger()
    root_logger.setLevel(getattr(logging, level.upper(), logging.INFO))
    root_logger.handlers.clear()

    formatter = JsonFormatter()
    redaction_filter = SecretRedactionFilter()

    stream_handler = logging.StreamHandler()
    stream_handler.setFormatter(formatter)
    stream_handler.addFilter(redaction_filter)
    root_logger.addHandler(stream_handler)

    logs_dir = REPO_ROOT / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)
    file_handler = RotatingFileHandler(
        logs_dir / "server.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    file_handler.addFilter(redaction_filter)
    root_logger.addHandler(file_handler)
