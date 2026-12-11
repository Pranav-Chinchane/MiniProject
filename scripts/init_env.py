"""Create .env with random secrets. Safe to re-run: an existing .env is kept."""

from __future__ import annotations

import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV = ROOT / ".env"


def main() -> None:
    if ENV.exists() and "--force" not in sys.argv:
        print(f".env already exists at {ENV} (use --force to regenerate).")
        return
    values = {
        "JWT_SECRET": secrets.token_urlsafe(48),
        "SERVICE_KEY": secrets.token_urlsafe(32),
        "DB_PATH": "data/app.db",
        "TOKEN_MINUTES": "60",
        "SEED_COORDINATOR_PASSWORD": secrets.token_urlsafe(9),
        "SEED_SCHEDULER_PASSWORD": secrets.token_urlsafe(9),
        "E1_URL": "http://127.0.0.1:8001",
        "E2_URL": "http://127.0.0.1:8002",
        "E3_URL": "http://127.0.0.1:8003",
    }
    ENV.write_text("".join(f"{k}={v}\n" for k, v in values.items()), encoding="utf-8")
    print(f"Wrote {ENV}")
    print("Login accounts (also in .env):")
    print(f"  coordinator / {values['SEED_COORDINATOR_PASSWORD']}   (Slot Coordinator, full access)")
    print(f"  scheduler   / {values['SEED_SCHEDULER_PASSWORD']}   (Airline Scheduler, view only)")


if __name__ == "__main__":
    main()
