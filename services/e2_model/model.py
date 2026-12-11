"""E2 - Integer-Programming Constraint Modelling Engine (owner: Abhay).

Sets:        F flights, R runways, T time bins (day_start .. latest arrival + max delay)
Parameters:  a_f scheduled arrival, b bin size, D max delay, cap(r,t) = floor(rate_r * b / 60),
             w_f = historic weight if historic else 1, d(f,t) = max(0, start(t) - a_f)
Variables:   x(f,r,t) in {0,1}, created only for eligible (f, t): bin ends after a_f and d(f,t) <= D
             (this applies "no slot before scheduled arrival" and "maximum delay" through the domain)
Constraints: sum_{r,t} x(f,r,t) = 1                for every flight      (one slot per flight)
             sum_f x(f,r,t) <= cap(r,t)            for every runway-bin  (declared rate)
Objective:   minimise sum w_f * d(f,t) * x(f,r,t)                         (weighted displacement)

Solved with SCIP (branch-and-bound). Deterministic: single thread, fixed variable order, node limit
as the work-based stop; the clock limit is only a backstop. Either limit -> TIMEOUT (UC-04).
The relative MIP gap is set to 0, so OPTIMAL means a proven optimum, not one within a tolerance.

Tie-break: the objective alone has many equal optima, because a flight costs the same on
every runway of a bin and two equal-weight delayed flights cost the same in either order. SCIP would
pick one of them arbitrarily, and E3 depends on the choice (a flight is "affected" by an event only if
its baseline runway is the event runway). So the solver's optimum is put into a canonical form:
  1. Arrival order within each weight class: the bins used by flights of equal weight are handed back
     in (scheduled_arrival, flight_number) order. Delay max(0, s - a) is convex, so the sorted
     matching never costs more, and the eligibility window [arrival bin, arrival + D] moves forward
     with the arrival, so it stays feasible. The per-bin counts do not change.
  2. Runways within each bin: flights in the same order go to the runway with the most capacity
     left in that bin, lowest runway id on a tie, which spreads the load across runways.
The result is checked: every flight eligible, every runway-bin within capacity, and the objective
equal to the solver's. If any check fails, the solver's own optimum is returned unchanged.
"""

from __future__ import annotations

import logging
import time

from ortools.linear_solver import pywraplp

from ..common import slots
from ..common.models import Flight, Runway, ScheduleEntry, SolveRequest, SolveResponse, sort_entries

log = logging.getLogger(__name__)

NODE_LIMIT = 200_000
TIME_LIMIT_MS = 30_000


def solve(req: SolveRequest, node_limit: int = NODE_LIMIT, time_limit_ms: int = TIME_LIMIT_MS) -> SolveResponse:
    t0 = time.perf_counter()
    s = req.scenario
    if not s.flights or not s.runways:
        return SolveResponse(status="INFEASIBLE", objective=None, entries=[], runtime_ms=0, reason="The scenario has no flights or no runways.")

    b, D = s.bin_minutes, req.max_delay
    last = max(f.scheduled_arrival for f in s.flights)
    T = slots.n_bins(s.day_start, b, last, D)
    runways = sorted(s.runways, key=lambda r: r.runway_id)
    flights = sorted(s.flights, key=lambda f: f.flight_id)

    solver = pywraplp.Solver.CreateSolver("SCIP")
    if solver is None:  # pragma: no cover - SCIP ships with OR-Tools wheels
        raise RuntimeError("SCIP solver is not available in this OR-Tools build")
    solver.SetNumThreads(1)
    solver.SetTimeLimit(time_limit_ms)
    solver.SetSolverSpecificParametersAsString(f"limits/nodes = {node_limit}\nrandomization/randomseedshift = 0\n")

    x: dict[tuple[int, int, int], pywraplp.Variable] = {}
    by_bin: dict[tuple[int, int], list[pywraplp.Variable]] = {}
    objective = solver.Objective()
    for f in flights:
        w = req.historic_weight if f.historic else 1.0
        first = max(0, slots.bin_of(f.scheduled_arrival, s.day_start, b))
        options = []
        for t in range(first, T):
            start = slots.bin_start(t, s.day_start, b)
            if not slots.eligible(start, b, f.scheduled_arrival, D):
                if slots.delay(start, f.scheduled_arrival) > D:
                    break
                continue
            for r in runways:
                if slots.capacity(r.declared_rate, r.runway_id, t, s.day_start, b, None) <= 0:
                    continue
                v = solver.BoolVar(f"x_{f.flight_id}_{r.runway_id}_{t}")
                x[(f.flight_id, r.runway_id, t)] = v
                by_bin.setdefault((r.runway_id, t), []).append(v)
                objective.SetCoefficient(v, w * slots.delay(start, f.scheduled_arrival))
                options.append(v)
        if not options:
            return SolveResponse(
                status="INFEASIBLE",
                objective=None,
                entries=[],
                runtime_ms=_ms(t0),
                reason=f"Flight {f.flight_number} has no slot within the {D}-minute maximum delay.",
            )
        solver.Add(sum(options) == 1)
    objective.SetMinimization()

    rate = {r.runway_id: r.declared_rate for r in runways}
    for (rid, t), vs in sorted(by_bin.items()):
        solver.Add(sum(vs) <= slots.capacity(rate[rid], rid, t, s.day_start, b, None))

    params = pywraplp.MPSolverParameters()
    params.SetDoubleParam(params.RELATIVE_MIP_GAP, 0.0)
    status = solver.Solve(params)
    if status == pywraplp.Solver.INFEASIBLE:
        return SolveResponse(status="INFEASIBLE", objective=None, entries=[], runtime_ms=_ms(t0),
                             reason=f"No schedule fits the runway rates within the {D}-minute maximum delay.")
    if status != pywraplp.Solver.OPTIMAL:
        return SolveResponse(status="TIMEOUT", objective=None, entries=[], runtime_ms=_ms(t0),
                             reason="The solver stopped at its limit before proving the best schedule.")

    by_id = {f.flight_id: f for f in flights}
    raw: list[ScheduleEntry] = []
    for (fid, rid, t), v in x.items():
        if v.solution_value() > 0.5:
            start = slots.bin_start(t, s.day_start, b)
            raw.append(ScheduleEntry(flight_id=fid, runway_id=rid, slot_start=start, delay=slots.delay(start, by_id[fid].scheduled_arrival)))

    def weight(f: Flight) -> float:
        return req.historic_weight if f.historic else 1.0

    entries = canonicalise(raw, by_id, runways, s.day_start, b, D, weight)
    if entries is None:
        log.warning("E2 tie-break check failed; returning the solver's own optimum")
        entries = raw
    return SolveResponse(status="OPTIMAL", objective=round(objective.Value(), 6), entries=sort_entries(entries), runtime_ms=_ms(t0))


def _cost(entries: list[ScheduleEntry], by_id: dict[int, Flight], weight) -> float:
    return sum(weight(by_id[e.flight_id]) * e.delay for e in entries)  # type: ignore[operator]


def canonicalise(
    entries: list[ScheduleEntry],
    by_id: dict[int, Flight],
    runways: list[Runway],
    day_start: int,
    b: int,
    D: int,
    weight,
) -> list[ScheduleEntry] | None:
    """Rewrite an optimal schedule into its canonical form (module docstring, "Tie-break").

    O(F log F). Returns None if the rewritten schedule fails a check, so the caller can keep the original.
    """
    order = lambda f: (f.scheduled_arrival, f.flight_number)  # noqa: E731
    bin_of = {e.flight_id: slots.bin_of(e.slot_start, day_start, b) for e in entries}  # type: ignore[arg-type]

    # 1. arrival order within each weight class
    classes: dict[float, list[Flight]] = {}
    for e in entries:
        f = by_id[e.flight_id]
        classes.setdefault(weight(f), []).append(f)
    new_bin: dict[int, int] = {}
    for group in classes.values():
        group.sort(key=order)
        for f, t in zip(group, sorted(bin_of[f.flight_id] for f in group)):
            new_bin[f.flight_id] = t

    # 2. runways within each bin: most capacity left, then lowest id
    per_bin: dict[int, list[Flight]] = {}
    for fid, t in new_bin.items():
        per_bin.setdefault(t, []).append(by_id[fid])
    out: list[ScheduleEntry] = []
    for t in sorted(per_bin):
        start = slots.bin_start(t, day_start, b)
        left = {r.runway_id: slots.cap(r.declared_rate, b) for r in runways}
        for f in sorted(per_bin[t], key=order):
            rid = max(left, key=lambda r: (left[r], -r))
            if left[rid] <= 0 or not slots.eligible(start, b, f.scheduled_arrival, D):
                return None
            left[rid] -= 1
            out.append(ScheduleEntry(flight_id=f.flight_id, runway_id=rid, slot_start=start, delay=slots.delay(start, f.scheduled_arrival)))

    if abs(_cost(out, by_id, weight) - _cost(entries, by_id, weight)) > 1e-6:
        return None
    return out


def _ms(t0: float) -> int:
    return max(1, round((time.perf_counter() - t0) * 1000))
