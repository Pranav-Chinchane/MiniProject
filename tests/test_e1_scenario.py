"""E1 - TC-FR-01, TC-FR-02, NFR-02 (data reproducibility)."""

from __future__ import annotations

import sqlite3

import pytest

from services.common.db import transaction
from services.common.models import ScenarioInput
from services.e1_scenario.generator import generate

BASE = dict(n_flights=200, n_airlines=5, n_runways=2, load_factor=0.85, historic_share=0.6, bin_minutes=15, day_start=360, day_end=1320)


@pytest.mark.parametrize("seed", [1, 2, 3, 42, 2026])
def test_same_seed_same_dataset(seed: int) -> None:  # TC-FR-01, NFR-02
    a = generate(ScenarioInput(seed=seed, **BASE))
    b = generate(ScenarioInput(seed=seed, **BASE))
    assert a.dataset_hash == b.dataset_hash and a == b


def test_counts_and_passenger_formula() -> None:  # TC-FR-01
    g = generate(ScenarioInput(seed=7, **BASE))
    assert len(g.flights) == 200 and len(g.airlines) == 5 and len(g.runways) == 2
    assert all(r.declared_rate in (24, 30, 36) for r in g.runways)
    assert all(f.passengers == round(f.seats * 0.85) for f in g.flights)
    assert all(360 <= f.scheduled_arrival < 1320 for f in g.flights)
    assert len({f.flight_number for f in g.flights}) == 200


def test_different_seed_different_dataset() -> None:
    assert generate(ScenarioInput(seed=1, **BASE)).dataset_hash != generate(ScenarioInput(seed=2, **BASE)).dataset_hash


def test_generate_store_and_identical_twin(api, coord) -> None:  # TC-FR-02, UC-02 boundary
    body = {**BASE, "seed": 99, "n_flights": 30}
    r1 = api.post("/api/scenarios", json=body, headers=coord)
    r2 = api.post("/api/scenarios", json=body, headers=coord)
    assert r1.status_code == 200 and r2.status_code == 200
    assert r2.json()["identical_to"] == r1.json()["scenario_id"]
    detail = api.get(f"/api/scenarios/{r1.json()['scenario_id']}", headers=coord).json()
    assert len(detail["flights"]) == 30


@pytest.mark.parametrize(
    "field,value",
    [("n_flights", 0), ("n_airlines", -1), ("load_factor", 1.5), ("load_factor", 0), ("historic_share", 2), ("bin_minutes", 7), ("day_end", 300)],
)
def test_invalid_input_rejected_and_named(api, coord, field, value) -> None:  # UC-02 exception flow
    r = api.post("/api/scenarios", json={**BASE, "seed": 1, field: value}, headers=coord)
    assert r.status_code == 422
    assert field in [d["loc"][-1] for d in r.json()["detail"]]


def test_event_rules(api, coord) -> None:  # TC-FR-02, UC-03
    sid = api.post("/api/scenarios", json={**BASE, "seed": 5, "n_flights": 20}, headers=coord).json()["scenario_id"]
    s = api.get(f"/api/scenarios/{sid}", headers=coord).json()
    rw = s["runways"][0]
    url = f"/api/scenarios/{sid}/events"
    bad = [
        ({"start_time": 600, "end_time": 590, "reduced_rate": 0}, "end_time"),
        ({"start_time": 100, "end_time": 200, "reduced_rate": 0}, "start_time"),
        ({"start_time": 600, "end_time": 660, "reduced_rate": rw["declared_rate"] + 1}, "reduced_rate"),
    ]
    for body, field in bad:
        r = api.post(url, json={"runway_id": rw["runway_id"], **body}, headers=coord)
        assert r.status_code == 422 and field in [d["loc"][-1] for d in r.json()["detail"]]
    ok = api.post(url, json={"runway_id": rw["runway_id"], "start_time": 600, "end_time": 660, "reduced_rate": 0}, headers=coord)
    assert ok.status_code == 200 and ok.json()["events"][-1]["reduced_rate"] == 0  # rate 0 = closure accepted


def test_integrity_violation_rolls_back(db) -> None:  # TC-FR-02: 0 rows written
    before = db.execute("SELECT COUNT(*) FROM scenario").fetchone()[0]
    with pytest.raises(sqlite3.IntegrityError):
        with transaction(db):
            db.execute("INSERT INTO scenario (seed,n_flights,n_airlines,n_runways,load_factor,historic_share,bin_minutes,day_start,day_end,dataset_hash,created_at) VALUES (1,1,1,1,0.8,0.5,15,360,1320,'h','t')")
            sid = db.execute("SELECT MAX(scenario_id) FROM scenario").fetchone()[0]
            db.execute("INSERT INTO flight (scenario_id,airline_id,flight_number,scheduled_arrival,seats,passengers,historic) VALUES (?,999999,'BAD1',400,100,80,0)", (sid,))
    assert db.execute("SELECT COUNT(*) FROM scenario").fetchone()[0] == before


def test_foreign_keys_are_on(db) -> None:
    assert db.execute("PRAGMA foreign_keys").fetchone()[0] == 1
