"""Independent schedule verifier (FR-09, NFR-03). It re-checks every hard rule itself; E2 and E3
never grade their own work. It uses only the shared slot maths from common/slots.py."""

from __future__ import annotations

from dataclasses import dataclass

from ..common import slots
from ..common.models import CapacityEvent, Scenario, ScheduleEntry


@dataclass(frozen=True)
class Violation:
    rule_code: str
    flight_id: int | None
    runway_id: int | None
    detail: str


def verify(
    scenario: Scenario,
    entries: list[ScheduleEntry],
    max_delay: int,
    event: CapacityEvent | None,
    allow_unassigned: bool,
) -> list[Violation]:
    s, b = scenario, scenario.bin_minutes
    flights = {f.flight_id: f for f in s.flights}
    runways = {r.runway_id: r for r in s.runways}
    out: list[Violation] = []

    # ONE_SLOT: every flight exactly once; the baseline may not leave a flight out.
    seen: dict[int, int] = {}
    for e in entries:
        seen[e.flight_id] = seen.get(e.flight_id, 0) + 1
    for fid, n in sorted(seen.items()):
        if n > 1:
            out.append(Violation("ONE_SLOT", fid, None, f"Flight appears {n} times in the schedule."))
    for fid in sorted(set(flights) - set(seen)):
        out.append(Violation("ONE_SLOT", fid, None, "Flight is missing from the schedule."))

    used: dict[tuple[int, int], list[int]] = {}
    for e in sorted(entries, key=lambda x: x.flight_id):
        f = flights.get(e.flight_id)
        if f is None:
            out.append(Violation("UNKNOWN_REF", e.flight_id, e.runway_id, "Flight is not in this scenario."))
            continue
        if e.runway_id is None or e.slot_start is None:
            if not allow_unassigned:
                out.append(Violation("ONE_SLOT", f.flight_id, None, "Flight has no slot; the baseline must place every flight."))
            continue
        if e.runway_id not in runways:
            out.append(Violation("UNKNOWN_REF", f.flight_id, e.runway_id, "Runway is not in this scenario."))
            continue
        if (e.slot_start - s.day_start) % b != 0 or e.slot_start < s.day_start:
            out.append(Violation("UNKNOWN_REF", f.flight_id, e.runway_id, f"Slot {e.slot_start} is not on the {b}-minute bin grid."))
            continue
        t = slots.bin_of(e.slot_start, s.day_start, b)
        if e.slot_start + b <= f.scheduled_arrival:
            out.append(Violation("BEFORE_SCHEDULED", f.flight_id, e.runway_id, "Slot ends before the scheduled arrival."))
        d = slots.delay(e.slot_start, f.scheduled_arrival)
        if d > max_delay:
            out.append(Violation("MAX_DELAY", f.flight_id, e.runway_id, f"Delay {d} min is above the {max_delay}-minute maximum."))
        if e.delay is not None and e.delay != d:
            out.append(Violation("UNKNOWN_REF", f.flight_id, e.runway_id, f"Reported delay {e.delay} does not match the slot ({d})."))
        used.setdefault((e.runway_id, t), []).append(f.flight_id)

    for (rid, t), fids in sorted(used.items()):
        c = slots.capacity(runways[rid].declared_rate, rid, t, s.day_start, b, event)
        if c == 0:
            for fid in fids:
                out.append(Violation("CLOSED_RUNWAY", fid, rid, f"Runway is closed in the bin starting {slots.bin_start(t, s.day_start, b)}."))
        elif len(fids) > c:
            out.append(Violation("CAPACITY", None, rid, f"{len(fids)} flights in a bin that holds {c} (bin starting {slots.bin_start(t, s.day_start, b)})."))
    return out
