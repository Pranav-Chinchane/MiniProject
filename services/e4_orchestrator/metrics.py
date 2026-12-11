"""The seven metrics (FR-09). Unassigned flights are left out of the delay sums and reported separately."""

from __future__ import annotations

from dataclasses import dataclass, field

from ..common import slots
from ..common.fairness import share_shift
from ..common.models import CapacityEvent, Scenario, ScheduleEntry


@dataclass
class Metrics:
    total_flight_delay: int
    total_passenger_delay: int
    max_flight_delay: int
    runway_utilization: float  # percent, 4 decimals
    runtime_ms: int
    airline_share_shift: float | None
    unassigned_count: int
    unassigned_passengers: int
    delay_per_airline: dict[int, int] = field(default_factory=dict)


def compute(scenario: Scenario, entries: list[ScheduleEntry], event: CapacityEvent | None, runtime_ms: int) -> Metrics:
    s = scenario
    flights = {f.flight_id: f for f in s.flights}
    assigned = [e for e in entries if e.runway_id is not None and e.slot_start is not None]
    delays = {e.flight_id: slots.delay(e.slot_start, flights[e.flight_id].scheduled_arrival) for e in assigned}  # type: ignore[arg-type]
    per_airline = {a.airline_id: 0 for a in s.airlines}
    for fid, d in delays.items():
        per_airline[flights[fid].airline_id] += d
    capacity = sum(
        slots.capacity(r.declared_rate, r.runway_id, t, s.day_start, s.bin_minutes, event)
        for r in s.runways
        for t in range(slots.day_bins(s.day_start, s.day_end, s.bin_minutes))
    )
    unassigned = [e for e in entries if e.runway_id is None]
    return Metrics(
        total_flight_delay=sum(delays.values()),
        total_passenger_delay=sum(flights[fid].passengers * d for fid, d in delays.items()),
        max_flight_delay=max(delays.values(), default=0),
        runway_utilization=round(len(assigned) / capacity * 100, 4) if capacity else 0.0,
        runtime_ms=runtime_ms,
        airline_share_shift=None,
        unassigned_count=len(unassigned),
        unassigned_passengers=sum(flights[e.flight_id].passengers for e in unassigned),
        delay_per_airline=per_airline,
    )


def affected_airline_delays(scenario: Scenario, entries: list[ScheduleEntry], affected: set[int]) -> dict[int, int]:
    flights = {f.flight_id: f for f in scenario.flights}
    per: dict[int, int] = {}
    for e in entries:
        if e.flight_id in affected and e.slot_start is not None:
            f = flights[e.flight_id]
            per[f.airline_id] = per.get(f.airline_id, 0) + slots.delay(e.slot_start, f.scheduled_arrival)
    return per


def airline_share_shift(scenario: Scenario, standard: list[ScheduleEntry], weighted: list[ScheduleEntry], affected: set[int]) -> float:
    ids = sorted(a.airline_id for a in scenario.airlines)
    return share_shift(affected_airline_delays(scenario, standard, affected), affected_airline_delays(scenario, weighted, affected), ids)
