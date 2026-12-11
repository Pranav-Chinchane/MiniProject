"""E3 - Capacity-Drop Slot Rationing Engine (owner: Pranav).

Pipe and filter: validate -> affected flights + free unit slots -> standard RBS (greedy)
-> weighted RBS (Hungarian) -> airline-share check -> share-constrained SCIP only if needed -> results.

Complexity (DAA write-up):
  Standard RBS: sort F affected flights O(F log F); each scans the sorted unit-slot list -> O(F * S).
  Weighted RBS: scipy.optimize.linear_sum_assignment on an F x (S + F) matrix (Jonker-Volgenant,
                a modern Hungarian-family method), O(n^3) time with n = S + F, O(F * (S + F)) space.
  Share-constrained step: integer program solved by branch-and-bound (exponential worst case),
                bounded by a node limit and a 20 s clock backstop.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

import numpy as np
from ortools.linear_solver import pywraplp
from scipy.optimize import linear_sum_assignment

from ..common import slots
from ..common.fairness import share_shift
from ..common.models import Flight, RationedSchedule, RationRequest, RationResponse, ScheduleEntry, sort_entries

NODE_LIMIT = 200_000
TIME_LIMIT_MS = 20_000
FORBIDDEN = 1e15


@dataclass(frozen=True)
class UnitSlot:
    t: int
    runway_id: int
    start: int


def _ms(t0: float) -> int:
    return max(1, round((time.perf_counter() - t0) * 1000))


def prepare(req: RationRequest) -> tuple[list[Flight], list[UnitSlot], dict[int, ScheduleEntry]]:
    """Affected flights and the free unit slots they may use (unaffected flights keep their slots)."""
    s, ev, b = req.scenario, req.event, req.scenario.bin_minutes
    base = {e.flight_id: e for e in req.baseline}
    flights = {f.flight_id: f for f in s.flights}
    last = max(f.scheduled_arrival for f in s.flights)
    T = slots.n_bins(s.day_start, b, last, req.max_delay)
    first_event_bin = max(0, slots.bin_of(ev.start_time, s.day_start, b))

    affected: list[Flight] = []
    used: dict[tuple[int, int], int] = {}
    for fid in sorted(base):
        e = base[fid]
        assert e.runway_id is not None and e.slot_start is not None
        t = slots.bin_of(e.slot_start, s.day_start, b)
        if slots.is_reduced(ev, e.runway_id, t, s.day_start, b):
            affected.append(flights[fid])
        else:
            used[(e.runway_id, t)] = used.get((e.runway_id, t), 0) + 1

    unit: list[UnitSlot] = []
    for t in range(first_event_bin, T):
        for r in sorted(s.runways, key=lambda r: r.runway_id):
            free = slots.capacity(r.declared_rate, r.runway_id, t, s.day_start, b, ev) - used.get((r.runway_id, t), 0)
            unit.extend(UnitSlot(t, r.runway_id, slots.bin_start(t, s.day_start, b)) for _ in range(max(0, free)))
    affected.sort(key=lambda f: (f.scheduled_arrival, f.flight_number))
    return affected, unit, base


def _eligible(f: Flight, u: UnitSlot, b: int, D: int) -> bool:
    return slots.eligible(u.start, b, f.scheduled_arrival, D)


def standard_rbs(affected: list[Flight], unit: list[UnitSlot], b: int, D: int) -> dict[int, UnitSlot | None]:
    """Greedy: in scheduled-arrival order, each flight takes the earliest free eligible slot (earliest bin, lowest runway)."""
    taken = [False] * len(unit)
    out: dict[int, UnitSlot | None] = {}
    for f in affected:  # already sorted by (scheduled_arrival, flight_number)
        out[f.flight_id] = None
        for i, u in enumerate(unit):
            if not taken[i] and _eligible(f, u, b, D):
                taken[i] = True
                out[f.flight_id] = u
                break
    return out


def weighted_rbs(affected: list[Flight], unit: list[UnitSlot], b: int, D: int) -> dict[int, UnitSlot | None]:
    """Assignment problem: minimise sum passengers x delay; leaving a flight out costs BIG x passengers."""
    F, S = len(affected), len(unit)
    if F == 0:
        return {}
    big = 10 * D
    cost = np.full((F, S + F), FORBIDDEN)
    for i, f in enumerate(affected):
        for j, u in enumerate(unit):
            if _eligible(f, u, b, D):
                cost[i, j] = f.passengers * slots.delay(u.start, f.scheduled_arrival)
        cost[i, S:] = big * max(1, f.passengers)  # dummy "unassigned" columns
    rows, cols = linear_sum_assignment(cost)
    return {affected[i].flight_id: (unit[j] if j < S else None) for i, j in zip(rows, cols)}


def airline_delays(assign: dict[int, UnitSlot | None], flights: dict[int, Flight]) -> dict[int, int]:
    """Delay minutes per airline over the affected, assigned flights (share-shift basis)."""
    per: dict[int, int] = {}
    for fid, u in assign.items():
        if u is not None:
            f = flights[fid]
            per[f.airline_id] = per.get(f.airline_id, 0) + slots.delay(u.start, f.scheduled_arrival)
    return per


def share_constrained(
    affected: list[Flight],
    unit: list[UnitSlot],
    b: int,
    D: int,
    tol: float,
    std_assign: dict[int, UnitSlot | None],
    airline_ids: list[int],
    flights: dict[int, Flight],
    node_limit: int = NODE_LIMIT,
    time_limit_ms: int = TIME_LIMIT_MS,
) -> tuple[dict[int, UnitSlot | None], str, list[str]]:
    """Same assignment problem (aggregated per runway-bin) plus, for every airline a:
         (s_a - m) * D_tot <= D_a <= (s_a + m) * D_tot,   s_a = S_a / S_tot (standard-RBS share),
       m = tol/100 minus a 0.001 pp safety margin. This is |D_a/D_tot - s_a| <= tol/100 multiplied by D_tot,
       so it is linear. Standard RBS always satisfies it (shift 0), so it is the starting hint."""
    big = 10 * D
    std_per = airline_delays(std_assign, flights)
    S_tot = sum(std_per.values())
    tol_c = round(tol * 100)

    # Unit slots in the same runway-bin are interchangeable, so the model works per bin with the bin's
    # free capacity. Same optimum as one variable per unit slot, without the symmetry that slows
    # branch-and-bound down.
    bins: dict[tuple[int, int], UnitSlot] = {}
    free: dict[tuple[int, int], int] = {}
    for u in unit:
        key = (u.t, u.runway_id)
        bins.setdefault(key, u)
        free[key] = free.get(key, 0) + 1
    keys = sorted(bins)

    solver = pywraplp.Solver.CreateSolver("SCIP")
    solver.SetNumThreads(1)
    solver.SetTimeLimit(time_limit_ms)
    solver.SetSolverSpecificParametersAsString(f"limits/nodes = {node_limit}\nrandomization/randomseedshift = 0\n")

    x: dict[tuple[int, tuple[int, int]], pywraplp.Variable] = {}
    u_var: dict[int, pywraplp.Variable] = {}
    obj = solver.Objective()
    per_bin: dict[tuple[int, int], list[pywraplp.Variable]] = {}
    D_a: dict[int, list[tuple[pywraplp.Variable, int]]] = {a: [] for a in airline_ids}
    for f in affected:
        opts = []
        for key in keys:
            u = bins[key]
            if _eligible(f, u, b, D):
                d = slots.delay(u.start, f.scheduled_arrival)
                v = solver.BoolVar(f"x_{f.flight_id}_{key[0]}_{key[1]}")
                x[(f.flight_id, key)] = v
                obj.SetCoefficient(v, f.passengers * d)
                per_bin.setdefault(key, []).append(v)
                D_a.setdefault(f.airline_id, []).append((v, d))
                opts.append(v)
        uv = solver.BoolVar(f"u_{f.flight_id}")
        u_var[f.flight_id] = uv
        obj.SetCoefficient(uv, big * max(1, f.passengers))
        solver.Add(sum(opts) + uv == 1)
    obj.SetMinimization()
    for key in sorted(per_bin):
        solver.Add(sum(per_bin[key]) <= free[key])

    if not x:  # no flight has an eligible slot: every flight is unassigned in any solution
        return {f.flight_id: None for f in affected}, "OPTIMAL", ["SHARE_CONSTRAINED"]
    d_tot = sum(v * d for terms in D_a.values() for v, d in terms)
    # |D_a / D_tot - s_a| <= tol/100, multiplied out by D_tot (linear, coefficients stay near the delay
    # values so the LP stays well conditioned). A 0.001 pp margin absorbs floating-point tolerance, so
    # the exact share shift computed afterwards never exceeds the tolerance.
    margin = (tol_c / 10000) - 0.00001
    for a in airline_ids:
        d_a = sum(v * d for v, d in D_a.get(a, []))
        s_a = std_per.get(a, 0) / S_tot if S_tot > 0 else 0.0
        solver.Add(d_a - (s_a + margin) * d_tot <= 0)
        solver.Add(d_a - (s_a - margin) * d_tot >= 0)

    # Hint: the standard RBS solution (always feasible: shift 0).
    hint_vars, hint_vals = [], []
    for f in affected:
        a = std_assign.get(f.flight_id)
        chosen = None if a is None else (a.t, a.runway_id)
        for (fid, key), v in x.items():
            if fid == f.flight_id:
                hint_vars.append(v)
                hint_vals.append(1.0 if key == chosen else 0.0)
        hint_vars.append(u_var[f.flight_id])
        hint_vals.append(1.0 if chosen is None else 0.0)
    solver.SetHint(hint_vars, hint_vals)

    status = solver.Solve()
    if status not in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
        return dict(std_assign), "FALLBACK_STANDARD", ["SHARE_CONSTRAINED", "TIME_LIMIT", "FALLBACK_STANDARD"]
    out: dict[int, UnitSlot | None] = {f.flight_id: None for f in affected}
    for (fid, key), v in x.items():
        if v.solution_value() > 0.5:
            out[fid] = bins[key]
    if status == pywraplp.Solver.OPTIMAL:
        return out, "OPTIMAL", ["SHARE_CONSTRAINED"]
    return out, "FEASIBLE", ["SHARE_CONSTRAINED", "TIME_LIMIT"]


def _entries(base: dict[int, ScheduleEntry], assign: dict[int, UnitSlot | None], flights: dict[int, Flight]) -> list[ScheduleEntry]:
    out = []
    for fid, e in base.items():
        if fid not in assign:
            out.append(e)
            continue
        u = assign[fid]
        if u is None:
            out.append(ScheduleEntry(flight_id=fid, runway_id=None, slot_start=None, delay=None))
        else:
            out.append(ScheduleEntry(flight_id=fid, runway_id=u.runway_id, slot_start=u.start,
                                     delay=slots.delay(u.start, flights[fid].scheduled_arrival)))
    return sort_entries(out)


def ration(req: RationRequest) -> RationResponse:
    s, b, D = req.scenario, req.scenario.bin_minutes, req.max_delay
    flights = {f.flight_id: f for f in s.flights}
    airline_ids = sorted(a.airline_id for a in s.airlines)
    affected, unit, base = prepare(req)

    t0 = time.perf_counter()
    std = standard_rbs(affected, unit, b, D)
    std_ms = _ms(t0)

    t1 = time.perf_counter()
    wgt = weighted_rbs(affected, unit, b, D)
    status, flags = "OPTIMAL", []
    shift = share_shift(airline_delays(std, flights), airline_delays(wgt, flights), airline_ids)
    if shift > req.fairness_tolerance + 1e-9:
        wgt, status, flags = share_constrained(affected, unit, b, D, req.fairness_tolerance, std, airline_ids, flights)
    wgt_ms = _ms(t1)

    return RationResponse(
        affected_flight_ids=sorted(f.flight_id for f in affected),
        standard=RationedSchedule(entries=_entries(base, std, flights), solver_status="COMPLETED", flags=[], runtime_ms=std_ms),
        weighted=RationedSchedule(entries=_entries(base, wgt, flights), solver_status=status, flags=flags, runtime_ms=wgt_ms),
    )
