"""Create (or reset) the two login accounts from the passwords in .env. There is no sign-up use case."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from services.common.config import ROOT, _read_env_file  # noqa: E402
from services.common.db import connect, init_db, transaction  # noqa: E402
from services.e4_orchestrator.auth import upsert_user  # noqa: E402


def main() -> None:
    env = _read_env_file(ROOT / ".env")
    init_db()
    conn = connect()
    try:
        with transaction(conn):
            upsert_user(conn, "coordinator", env["SEED_COORDINATOR_PASSWORD"], "COORDINATOR")
            upsert_user(conn, "scheduler", env["SEED_SCHEDULER_PASSWORD"], "AIRLINE_SCHEDULER")
    finally:
        conn.close()
    print("Seeded users: coordinator (Slot Coordinator), scheduler (Airline Scheduler). Passwords are in .env.")


if __name__ == "__main__":
    main()
