"""Controlled one-time CLI to bootstrap an initial administrator account in MongoDB Atlas."""

from __future__ import annotations

import argparse
import asyncio
import secrets
import sys

from app.auth.security import hash_password
from app.core.config import get_settings
from app.database.client import DatabaseManager
from app.database.indexes import ensure_collections_and_indexes
from app.database.models import UserDocument

_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
_LOWER = "abcdefghijkmnpqrstuvwxyz"
_DIGITS = "23456789"
_SPECIAL = "@#$%^&*!_-"
_ALL_SAFE = _UPPER + _LOWER + _DIGITS + _SPECIAL


def generate_strong_password(length: int = 20) -> str:
    """Generate a cryptographically random password meeting application strength policy."""
    chars = [
        secrets.choice(_UPPER),
        secrets.choice(_LOWER),
        secrets.choice(_DIGITS),
        secrets.choice(_SPECIAL),
        *(secrets.choice(_ALL_SAFE) for _ in range(max(12, length) - 4)),
    ]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


async def bootstrap_admin_account(*, email: str = "admin@intelliwander.app", force_check_only: bool = False) -> int:
    """Provision at most one initial administrator account with Argon2id hashing and rotation flag."""
    settings = get_settings()
    db_mgr = DatabaseManager()
    connected = await db_mgr.connect(settings)
    if not connected or db_mgr.database is None:
        print(f"[bootstrap] Error connecting to MongoDB: {db_mgr.last_error}", file=sys.stderr)
        return 3
    db = db_mgr.database
    try:
        await ensure_collections_and_indexes(db)

        existing_admin = await db["users"].find_one({"role": "admin"})
        if existing_admin is not None:
            print(
                f"[bootstrap] Administrator account already exists ({existing_admin.get('email')}). "
                "No duplicate created and existing credentials were left untouched."
            )
            return 0

        if force_check_only:
            print("[bootstrap] No administrator account currently exists.")
            return 1

        normalized_email = email.strip().lower()
        conflict_user = await db["users"].find_one({"email": normalized_email})
        if conflict_user is not None:
            print(
                f"[bootstrap] Error: non-admin account already uses '{normalized_email}'. "
                "Specify a dedicated admin email with --email.",
                file=sys.stderr,
            )
            return 2

        raw_password = generate_strong_password(20)
        pw_hash = await hash_password(raw_password)
        admin_doc = UserDocument(
            email=normalized_email,
            first_name="Platform",
            last_name="Administrator",
            password_hash=pw_hash,
            role="admin",
            preferred_currency="USD",
            preferred_lang="en",
            must_change_password=True,
            is_active=True,
        ).model_dump(by_alias=True, exclude_none=True)

        await db["users"].insert_one(admin_doc)
        print("\n=== IntelliWander Initial Administrator Provisioned ===")
        print(f"Email:              {normalized_email}")
        print(f"Temporary Password: {raw_password}")
        print("Role:               admin")
        print("Password Hash:      Argon2id stored in MongoDB (no plaintext stored)")
        print("Security Action:    You MUST change this temporary password upon first login to /admin.")
        print("======================================================\n")
        return 0
    finally:
        await db_mgr.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision an initial IntelliWander administrator account.")
    parser.add_argument("--email", default="admin@intelliwander.app", help="Administrator login email")
    parser.add_argument("--check", action="store_true", help="Check whether an admin exists without creating one")
    args = parser.parse_args()
    exit_code = asyncio.run(bootstrap_admin_account(email=args.email, force_check_only=args.check))
    raise SystemExit(exit_code)


if __name__ == "__main__":
    main()
