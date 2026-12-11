"""E2 - TC-FR-03, TC-FR-04: brute-force optimum, historic priority, infeasibility, 0 violations."""

from __future__ import annotations

import itertools
import random

import pytest

from services.common import slots
from services.common.models import ScheduleEntry, SolveRequest
from services.e2_model.model import canonicalise, solve
from services.e4_orchestrator.verifier import verify

from .conftest import make_scenario


def brute_force(scenario, max_delay: int, w: float) -> float:
    s, b = scenario, scenario.bin_minutes
    last = max(f.scheduled_arrival for f in s.flights)
    T = slots.n_bins(s.day_start, b, last, max_delay)
    options = []
    for f in s.flights:
        opts = []
        for t in range(T):
            start = slots.bin_start(t, s.day_start, b)
            if slots.eligible(start, b, f.scheduled_arrival, max_delay):
                for r in s.runways:
                    opts.append((r.runway_id, t, (w if f.historic else 1) * slots.delay(start, f.scheduled_arrival)))
        options.append(opts)
    rates = {r.runway_id: r.declared_rate for r in s.runways}
    best = float("inf")
    for combo in itertools.product(*options):
        used: dict = {}
        for rid, t, _ in combo:
            used[(rid, t)] = used.get((rid, t), 0) + 1
        if all(n <= slots.cap(rates[rid], b) for (rid, t), n in used.items()):
            best = min(best, sum(c for *_, c in combo))
    return best


@pytest.mark.parametrize("seed", [11, 22, 33])
def test_objective_equals_brute_force_on_6_flights(seed: int) -> None:  # TC-FR-04
    rng = random.Random(seed)
    flights = [(1 + i % 2, 480 + rng.randint(0, 20), rng.randint(50, 300), rng.random() < 0.5) for i in range(6)]
    sc = make_scenario(flights, runways=[8])  # one runway, 2 flights per 15-min bin
    res = solve(SolveRequest(scenario=sc, max_delay=45, historic_weight=3))
    assert res.status == "OPTIMAL"
    assert res.objective == pytest.approx(brute_force(sc, 45, 3))
    assert verify(sc, res.entries, 45, None, allow_unassigned=False) == []


def test_historic_flight_displaced_less() -> None:  # TC-FR-04 constructed conflict
    sc = make_scenario([(1, 480, 100, False), (2, 480, 100, True)], runways=[4])  # 1 flight per bin
    res = solve(SolveRequest(scenario=sc, max_delay=60, historic_weight=3))
    d = {e.flight_id: e.delay for e in res.entries}
    assert d[2] < d[1]


def test_infeasible_reported() -> None:  # TC-FR-04
    sc = make_scenario([(1, 480, 100, False)] * 5, runways=[4])  # 5 flights, 1 per bin, max delay 15 -> 2 bins
    res = solve(SolveRequest(scenario=sc, max_delay=15, historic_weight=3))
    assert res.status == "INFEASIBLE" and res.entries == []


def test_zero_violations_on_generated_scenarios() -> None:  # TC-FR-03 (10 seeds)
    from services.common.models import ScenarioInput
    from services.e1_scenario.generator import generate

    for seed in range(10):
        inp = ScenarioInput(seed=seed, n_flights=120, n_airlines=4, n_runways=2)
        g = generate(inp)
        sc = make_scenario(
            [(f.airline_index + 1, f.scheduled_arrival, f.passengers, f.historic) for f in g.flights],
            runways=[r.declared_rate for r in g.runways], airlines=4,
        )
        res = solve(SolveRequest(scenario=sc, max_delay=120, historic_weight=3))
        assert res.status == "OPTIMAL", res.reason
        assert verify(sc, res.entries, 120, None, allow_unassigned=False) == []


def _generated(seed: int, n: int = 120):
    from services.common.models import ScenarioInput
    from services.e1_scenario.generator import generate

    g = generate(ScenarioInput(seed=seed, n_flights=n, n_airlines=4, n_runways=2))
    return make_scenario(
        [(f.airline_index + 1, f.scheduled_arrival, f.passengers, f.historic) for f in g.flights],
        runways=[r.declared_rate for r in g.runways], airlines=4,
    )


def test_tie_break_swaps_equal_weight_flights_into_arrival_order() -> None:  # E2 tie-break
    # one runway, 1 landing per 15-min bin. H (historic) keeps 07:45; N1 and N2 must use 08:00 and 08:15.
    # N1@08:00 + N2@08:15 = 14 + 28 = 42 = N2@08:00 + N1@08:15 (13 + 29): a true tie, so arrival order decides.
    sc = make_scenario([(1, 465, 100, True), (1, 466, 100, False), (2, 467, 100, False)], runways=[4])
    res = solve(SolveRequest(scenario=sc, max_delay=60, historic_weight=3))
    slot = {e.flight_id: e.slot_start for e in res.entries}
    assert res.objective == 42
    assert slot == {1: 465, 2: 480, 3: 495}

    # the same answer whichever of the two tied optima the solver returned
    by_id = {f.flight_id: f for f in sc.flights}
    swapped = [
        ScheduleEntry(flight_id=1, runway_id=1, slot_start=465, delay=0),
        ScheduleEntry(flight_id=2, runway_id=1, slot_start=495, delay=29),
        ScheduleEntry(flight_id=3, runway_id=1, slot_start=480, delay=13),
    ]
    w = lambda f: 3.0 if f.historic else 1.0  # noqa: E731
    fixed = canonicalise(swapped, by_id, sc.runways, sc.day_start, 15, 60, w)
    assert fixed is not None
    assert sorted(fixed, key=lambda e: e.flight_id) == res.entries


def test_tie_break_spreads_a_bin_across_runways() -> None:  # E2 tie-break
    # two flights in the same bin, two equal runways: one each, the earlier flight on the lower runway id
    sc = make_scenario([(1, 482, 100, False), (2, 481, 100, False)], runways=[8, 8])
    res = solve(SolveRequest(scenario=sc, max_delay=60, historic_weight=3))
    rw = {e.flight_id: e.runway_id for e in res.entries}
    assert rw == {2: 1, 1: 2}


@pytest.mark.parametrize("seed", range(5))
def test_tie_break_rules_hold_on_generated_scenarios(seed: int) -> None:  # E2 tie-break
    sc = _generated(seed)
    res = solve(SolveRequest(scenario=sc, max_delay=120, historic_weight=3))
    assert res.status == "OPTIMAL"
    by_id = {f.flight_id: f for f in sc.flights}
    w = lambda f: 3.0 if f.historic else 1.0  # noqa: E731

    # the objective is unchanged and the schedule still passes the verifier
    assert sum(w(by_id[e.flight_id]) * e.delay for e in res.entries) == pytest.approx(res.objective)
    assert verify(sc, res.entries, 120, None, allow_unassigned=False) == []

    # rule 1: within a weight class, a flight scheduled earlier never lands in a later bin
    for hist in (True, False):
        cls = sorted((e for e in res.entries if by_id[e.flight_id].historic is hist),
                     key=lambda e: (by_id[e.flight_id].scheduled_arrival, by_id[e.flight_id].flight_number))
        starts = [e.slot_start for e in cls]
        assert starts == sorted(starts)

    # rule 2: inside each bin, runway loads differ by at most one when the runways have equal capacity
    caps = {r.runway_id: slots.cap(r.declared_rate, sc.bin_minutes) for r in sc.runways}
    if len(set(caps.values())) == 1:
        for t in {e.slot_start for e in res.entries}:
            load = [sum(1 for e in res.entries if e.slot_start == t and e.runway_id == r) for r in caps]
            assert max(load) - min(load) <= 1


def test_deterministic() -> None:  # NFR-02
    sc = make_scenario([(1 + i % 2, 480 + i, 100 + i, i % 3 == 0) for i in range(30)], runways=[24, 30])
    a = solve(SolveRequest(scenario=sc, max_delay=120, historic_weight=3))
    b = solve(SolveRequest(scenario=sc, max_delay=120, historic_weight=3))
    assert a.entries == b.entries and a.objective == b.objective
