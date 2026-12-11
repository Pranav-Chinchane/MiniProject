"""E4 - TC-FR-08, TC-FR-09, TC-FR-10, TC-NFR-01..04."""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

import jwt
import pytest

from services.common.config import get_settings
from services.common.models import CapacityEvent, ScheduleEntry
from services.e4_orchestrator.metrics import compute
from services.e4_orchestrator.verifier import verify

from .conftest import make_scenario

PROTECTED = [
    ("GET", "/api/auth/me"), ("GET", "/api/scenarios"), ("GET", "/api/scenarios/1"), ("GET", "/api/runs"), ("GET", "/api/runs/1"),
    ("POST", "/api/scenarios"), ("DELETE", "/api/scenarios/1"), ("POST", "/api/scenarios/1/events"), ("POST", "/api/runs"), ("POST", "/api/runs/1/rerun"),
]
WRITES = [p for p in PROTECTED if p[0] != "GET"]


def _expired_token() -> str:
    past = datetime.now(timezone.utc) - timedelta(hours=2)
    return jwt.encode({"sub": "coordinator", "role": "COORDINATOR", "iat": past, "exp": past + timedelta(minutes=1)}, get_settings().jwt_secret, algorithm="HS256")


@pytest.mark.parametrize("method,path", PROTECTED)
@pytest.mark.parametrize("token", [None, "not-a-jwt", "expired", "wrong-key"])
def test_bad_token_gets_401(api, method, path, token) -> None:  # TC-NFR-04
    headers = {}
    if token == "expired":
        headers = {"Authorization": f"Bearer {_expired_token()}"}
    elif token == "wrong-key":
        headers = {"Authorization": "Bearer " + jwt.encode({"sub": "coordinator", "role": "COORDINATOR", "exp": 9999999999}, "x" * 40, algorithm="HS256")}
    elif token:
        headers = {"Authorization": f"Bearer {token}"}
    assert api.request(method, path, headers=headers, json={}).status_code == 401


@pytest.mark.parametrize("method,path", WRITES)
def test_scheduler_gets_403_on_writes(api, sched, method, path) -> None:  # TC-FR-08
    assert api.request(method, path, headers=sched, json={}).status_code == 403


def test_login(api) -> None:  # TC-FR-08
    assert api.post("/api/auth/login", json={"username": "coordinator", "password": "nope"}).status_code == 401
    r = api.post("/api/auth/login", json={"username": "coordinator", "password": "coord-pass"})
    assert r.status_code == 200 and r.json()["role"] == "COORDINATOR"


def test_passwords_stored_as_hashes(db) -> None:  # TC-NFR-04
    for row in db.execute("SELECT password_hash FROM user_account"):
        assert row[0].startswith("$2") and row[0] not in ("coord-pass", "sched-pass")


def test_verifier_flags_injected_violations() -> None:  # TC-FR-09, TC-NFR-03 (5 injected)
    sc = make_scenario([(1, 480, 100, False), (1, 480, 100, False), (2, 490, 100, False)], runways=[4])  # 1 per bin
    ev = CapacityEvent(event_id=1, runway_id=1, start_time=540, end_time=600, reduced_rate=0)
    good = [ScheduleEntry(flight_id=1, runway_id=1, slot_start=480, delay=0), ScheduleEntry(flight_id=2, runway_id=1, slot_start=495, delay=15),
            ScheduleEntry(flight_id=3, runway_id=1, slot_start=510, delay=20)]
    assert verify(sc, good, 60, ev, allow_unassigned=False) == []
    cases = {
        "CAPACITY": [good[0], ScheduleEntry(flight_id=2, runway_id=1, slot_start=480, delay=0), good[2]],
        "BEFORE_SCHEDULED": [good[0], good[1], ScheduleEntry(flight_id=3, runway_id=1, slot_start=465, delay=0)],
        "MAX_DELAY": [good[0], good[1], ScheduleEntry(flight_id=3, runway_id=1, slot_start=600, delay=110)],
        "CLOSED_RUNWAY": [good[0], good[1], ScheduleEntry(flight_id=3, runway_id=1, slot_start=540, delay=50)],
        "ONE_SLOT": [good[0], good[1]],
    }
    for rule, entries in cases.items():
        found = {v.rule_code for v in verify(sc, entries, 60, ev, allow_unassigned=False)}
        assert rule in found, (rule, found)


def test_metrics_match_hand_calculation() -> None:  # TC-FR-09
    sc = make_scenario([(1, 480, 100, False), (2, 485, 200, False), (2, 490, 50, False)], runways=[8], day_start=480, day_end=540)
    entries = [ScheduleEntry(flight_id=1, runway_id=1, slot_start=480, delay=0), ScheduleEntry(flight_id=2, runway_id=1, slot_start=495, delay=10),
               ScheduleEntry(flight_id=3, runway_id=None, slot_start=None, delay=None)]
    m = compute(sc, entries, None, 7)
    assert (m.total_flight_delay, m.total_passenger_delay, m.max_flight_delay) == (10, 2000, 10)
    assert m.delay_per_airline == {1: 0, 2: 10}
    assert (m.unassigned_count, m.unassigned_passengers) == (1, 50)
    assert m.runway_utilization == pytest.approx(2 / 8 * 100)  # 4 bins x 2 per bin


@pytest.fixture(scope="module")
def demo(api, coord):
    body = dict(n_flights=200, n_airlines=5, n_runways=2, seed=42, load_factor=0.85, historic_share=0.6, bin_minutes=15, day_start=360, day_end=1320)
    sid = api.post("/api/scenarios", json=body, headers=coord).json()["scenario_id"]
    s = api.get(f"/api/scenarios/{sid}", headers=coord).json()
    ev = api.post(f"/api/scenarios/{sid}/events", json={"runway_id": s["runways"][0]["runway_id"], "start_time": 480, "end_time": 540, "reduced_rate": 0}, headers=coord).json()["events"][-1]
    return sid, ev["event_id"]


def test_run_all_end_to_end_and_timing(api, coord, demo) -> None:  # UC-04, TC-FR-10, TC-NFR-01, TC-NFR-03
    sid, eid = demo
    t0 = time.perf_counter()
    r = api.post("/api/runs", json={"scenario_id": sid, "event_id": eid, "max_delay": 120, "fairness_tolerance": 5, "historic_weight": 3}, headers=coord)
    elapsed = time.perf_counter() - t0
    assert r.status_code == 200, r.text
    run = r.json()
    assert elapsed <= 60, f"Run All took {elapsed:.1f} s"
    assert run["status"] == "COMPLETED"
    assert [s["method"] for s in run["schedules"]] == ["BASELINE", "STANDARD_RBS", "WEIGHTED_RBS"]
    assert all(s["is_valid"] and not s["violations"] for s in run["schedules"])
    assert run["affected_flight_ids"]
    w = run["schedules"][2]["metrics"]
    assert w["airline_share_shift"] is not None and w["airline_share_shift"] <= 5
    stored = api.get(f"/api/runs/{run['run_id']}", headers=coord).json()
    assert stored["schedules"] == run["schedules"]  # dashboard values match what is stored


def test_rerun_reproduces(api, coord, sched, demo) -> None:  # UC-06, TC-NFR-02
    sid, eid = demo
    first = api.post("/api/runs", json={"scenario_id": sid, "event_id": eid}, headers=coord).json()
    again = api.post(f"/api/runs/{first['run_id']}/rerun", headers=coord).json()
    assert again["rerun_of"] == first["run_id"] and again["reproducible"] is True
    assert api.get(f"/api/runs/{again['run_id']}", headers=sched).status_code == 200  # scheduler can view


def test_baseline_only_without_event(api, coord, demo) -> None:  # UC-04 boundary
    sid, _ = demo
    run = api.post("/api/runs", json={"scenario_id": sid, "event_id": None}, headers=coord).json()
    assert run["status"] == "BASELINE_ONLY" and [s["method"] for s in run["schedules"]] == ["BASELINE"]


def test_infeasible_baseline_fails_run(api, coord) -> None:  # UC-04 exception
    body = dict(n_flights=300, n_airlines=3, n_runways=1, seed=3, load_factor=0.85, historic_share=0.5, bin_minutes=15, day_start=360, day_end=480)
    sid = api.post("/api/scenarios", json=body, headers=coord).json()["scenario_id"]
    run = api.post("/api/runs", json={"scenario_id": sid, "max_delay": 15}, headers=coord).json()
    assert run["status"] == "FAILED" and "infeasible" in run["failure_reason"].lower() and run["schedules"] == []


def test_delete_needs_confirm_when_runs_exist(api, coord) -> None:  # UC-07
    body = dict(n_flights=20, n_airlines=2, n_runways=1, seed=8)
    sid = api.post("/api/scenarios", json=body, headers=coord).json()["scenario_id"]
    api.post("/api/runs", json={"scenario_id": sid}, headers=coord)
    assert api.delete(f"/api/scenarios/{sid}", headers=coord).status_code == 409
    assert api.delete(f"/api/scenarios/{sid}?confirm=true", headers=coord).status_code == 204
    assert api.get(f"/api/scenarios/{sid}", headers=coord).status_code == 404
    runs = api.get("/api/runs", headers=coord).json()
    assert all(r["scenario_id"] != sid for r in runs)  # runs cascaded away
