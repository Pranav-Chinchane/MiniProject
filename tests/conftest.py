"""Test setup: temporary database and secrets; E4 talks to E1-E3 in-process (no servers needed)."""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

_TMP = Path(tempfile.mkdtemp(prefix="slot-tests-"))
os.environ.update({
    "JWT_SECRET": "test-jwt-secret-not-for-production-0123456789",
    "SERVICE_KEY": "test-service-key",
    "DB_PATH": str(_TMP / "test.db"),
    "TOKEN_MINUTES": "60",
})

from fastapi.testclient import TestClient  # noqa: E402

from services.common.config import get_settings  # noqa: E402
from services.common.db import connect, init_db, transaction  # noqa: E402
from services.common.models import Airline, CapacityEvent, Flight, Runway, Scenario  # noqa: E402
from services.e1_scenario.app import app as e1_app  # noqa: E402
from services.e2_model.app import app as e2_app  # noqa: E402
from services.e3_rationing.app import app as e3_app  # noqa: E402
from services.e4_orchestrator import engines  # noqa: E402
from services.e4_orchestrator.app import app as e4_app  # noqa: E402
from services.e4_orchestrator.auth import upsert_user  # noqa: E402

get_settings.cache_clear()
init_db()
_conn = connect()
with transaction(_conn):
    upsert_user(_conn, "coordinator", "coord-pass", "COORDINATOR")
    upsert_user(_conn, "scheduler", "sched-pass", "AIRLINE_SCHEDULER")
_conn.close()

_APPS = {"e1": e1_app, "e2": e2_app, "e3": e3_app}
engines.client_factory = lambda name: TestClient(_APPS[name], base_url=f"http://{name}")


@pytest.fixture(scope="session")
def api() -> TestClient:
    return TestClient(e4_app)


def _login(api: TestClient, user: str, pw: str) -> dict[str, str]:
    r = api.post("/api/auth/login", json={"username": user, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(scope="session")
def coord(api: TestClient) -> dict[str, str]:
    return _login(api, "coordinator", "coord-pass")


@pytest.fixture(scope="session")
def sched(api: TestClient) -> dict[str, str]:
    return _login(api, "scheduler", "sched-pass")


@pytest.fixture()
def db():
    conn = connect()
    yield conn
    conn.close()


def make_scenario(
    flights: list[tuple[int, int, int, bool]],
    runways: list[int],
    bin_minutes: int = 15,
    day_start: int = 360,
    day_end: int = 1320,
    airlines: int = 2,
    events: list[CapacityEvent] | None = None,
) -> Scenario:
    """flights: (airline_id, scheduled_arrival, passengers, historic). runways: declared rates; ids start at 1."""
    return Scenario(
        scenario_id=1, seed=0, n_flights=len(flights), n_airlines=airlines, n_runways=len(runways),
        load_factor=1.0, historic_share=0.0, bin_minutes=bin_minutes, day_start=day_start, day_end=day_end,
        dataset_hash="test", created_at="now", identical_to=None, event_count=0, run_count=0,
        airlines=[Airline(airline_id=i + 1, airline_code=f"A{i + 1}", airline_name=f"A{i + 1}") for i in range(airlines)],
        runways=[Runway(runway_id=i + 1, runway_name=f"RW{i + 1}", declared_rate=r) for i, r in enumerate(runways)],
        flights=[
            Flight(flight_id=i + 1, airline_id=a, flight_number=f"F{i + 1:03d}", scheduled_arrival=t, seats=max(p, 1), passengers=p, historic=h)
            for i, (a, t, p, h) in enumerate(flights)
        ],
        events=events or [],
    )
