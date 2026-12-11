"""E3 - TC-FR-05, TC-FR-06, TC-FR-07."""

from __future__ import annotations

import pytest

from services.common.models import CapacityEvent, RationRequest, ScenarioInput, ScheduleEntry, SolveRequest
from services.e1_scenario.generator import generate
from services.e2_model.model import solve
from services.e3_rationing.rationing import ration
from services.e4_orchestrator.metrics import airline_share_shift, compute
from services.e4_orchestrator.verifier import verify

from .conftest import make_scenario


def _req(sc, baseline, event, max_delay=120, tol=5.0):
    return RationRequest(scenario=sc, baseline=baseline, event=event, max_delay=max_delay, fairness_tolerance=tol)


def test_shortfall_gives_unassigned() -> None:  # TC-FR-05: 10 affected, 6 usable slots -> 4 unassigned
    sc = make_scenario([(1, 480, 100, False)] * 10, runways=[40, 8])  # RW1 holds 10 per bin, RW2 holds 2
    baseline = [ScheduleEntry(flight_id=i, runway_id=1, slot_start=480, delay=0) for i in range(1, 11)]
    ev = CapacityEvent(event_id=1, runway_id=1, start_time=480, end_time=600, reduced_rate=0)
    res = ration(_req(sc, baseline, ev, max_delay=30))  # RW2 bins 480, 495, 510 -> 6 slots
    for sched in (res.standard, res.weighted):
        assert sum(e.runway_id is None for e in sched.entries) == 4
        assert verify(sc, sched.entries, 30, ev, allow_unassigned=True) == []


@pytest.mark.parametrize("case", range(5))
def test_standard_follows_arrival_order(case: int) -> None:  # TC-FR-05 (5 of 5)
    arrivals = [480 + (7 * i * (case + 1)) % 40 for i in range(6)]
    sc = make_scenario([(1, t, 100 + i, False) for i, t in enumerate(arrivals)], runways=[40, 4])
    baseline = [ScheduleEntry(flight_id=i + 1, runway_id=1, slot_start=480 + (t - 480) // 15 * 15, delay=max(0, 480 + (t - 480) // 15 * 15 - t)) for i, t in enumerate(arrivals)]
    ev = CapacityEvent(event_id=1, runway_id=1, start_time=480, end_time=600, reduced_rate=0)
    std = {e.flight_id: e for e in ration(_req(sc, baseline, ev)).standard.entries}
    by_arrival = sorted(range(1, 7), key=lambda i: (arrivals[i - 1], f"F{i:03d}"))
    starts = [std[i].slot_start for i in by_arrival]
    assert starts == sorted(starts)  # earlier scheduled arrival never gets a later slot


def _generated(seed: int):
    g = generate(ScenarioInput(seed=seed, n_flights=200, n_airlines=5, n_runways=2))
    sc = make_scenario([(f.airline_index + 1, f.scheduled_arrival, f.passengers, f.historic) for f in g.flights],
                       runways=[r.declared_rate for r in g.runways], airlines=5)
    base = solve(SolveRequest(scenario=sc, max_delay=120, historic_weight=3))
    assert base.status == "OPTIMAL"
    peak = 360 + 144  # morning bank (15% into the day)
    ev = CapacityEvent(event_id=1, runway_id=1, start_time=peak - 30, end_time=peak + 30, reduced_rate=0)
    return sc, base.entries, ev


@pytest.mark.parametrize("seed", range(10))
def test_weighted_beats_standard_and_stays_fair(seed: int) -> None:  # TC-FR-06, TC-FR-07, NFR-03
    sc, baseline, ev = _generated(seed)
    res = ration(_req(sc, baseline, ev))
    affected = set(res.affected_flight_ids)
    assert affected
    ms = compute(sc, res.standard.entries, ev, 1)
    mw = compute(sc, res.weighted.entries, ev, 1)
    if ms.unassigned_count == 0 and mw.unassigned_count == 0:
        assert mw.total_passenger_delay <= ms.total_passenger_delay
    else:
        assert mw.unassigned_passengers <= ms.unassigned_passengers
    assert airline_share_shift(sc, res.standard.entries, res.weighted.entries, affected) <= 5 + 1e-9
    for sched in (res.standard, res.weighted):
        assert verify(sc, sched.entries, 120, ev, allow_unassigned=True) == []


def test_two_airline_share_constraint_binds() -> None:  # TC-FR-07 two-airline example
    # Airline 2 flies small jets that arrive first; airline 1 flies widebodies. Unconstrained weighting
    # would push nearly all delay onto airline 2; the share limit must pull it back within 5 pp.
    flights = [(2, 478, 50, False), (2, 479, 50, False), (1, 480, 300, False), (1, 481, 300, False)]
    sc = make_scenario(flights, runways=[16, 4])
    baseline = [ScheduleEntry(flight_id=i, runway_id=1, slot_start=480, delay=480 - flights[i - 1][1] if 480 > flights[i - 1][1] else 0) for i in range(1, 5)]
    ev = CapacityEvent(event_id=1, runway_id=1, start_time=480, end_time=540, reduced_rate=0)
    res = ration(_req(sc, baseline, ev, max_delay=60, tol=5))
    assert "SHARE_CONSTRAINED" in res.weighted.flags
    affected = set(res.affected_flight_ids)
    assert airline_share_shift(sc, res.standard.entries, res.weighted.entries, affected) <= 5 + 1e-9
    ms, mw = compute(sc, res.standard.entries, ev, 1), compute(sc, res.weighted.entries, ev, 1)
    assert mw.total_passenger_delay <= ms.total_passenger_delay


def test_heavier_flight_wins_contested_slot() -> None:  # TC-FR-06
    sc = make_scenario([(1, 480, 60, False), (2, 481, 300, False)], runways=[16, 4])
    baseline = [ScheduleEntry(flight_id=i, runway_id=1, slot_start=480, delay=0) for i in (1, 2)]
    ev = CapacityEvent(event_id=1, runway_id=1, start_time=480, end_time=540, reduced_rate=0)
    w = {e.flight_id: e for e in ration(_req(sc, baseline, ev, tol=100)).weighted.entries}
    assert w[2].slot_start < w[1].slot_start
