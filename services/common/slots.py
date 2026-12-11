"""Slot maths shared by E2, E3 and the E4 verifier. The single source of truth.

A slot is a (runway, time bin) pair. Bin t starts at day_start + t * bin_minutes.
Capacity of a bin = floor(rate * bin_minutes / 60), with rate in arrivals per hour.
A flight may use bin t only if the bin ends after its scheduled arrival.
Delay = max(0, bin_start - scheduled_arrival), always measured from the scheduled arrival.
"""

from __future__ import annotations

from .models import CapacityEvent


def cap(rate: int, bin_minutes: int) -> int:
    return (rate * bin_minutes) // 60


def bin_start(t: int, day_start: int, bin_minutes: int) -> int:
    return day_start + t * bin_minutes


def bin_of(minute: int, day_start: int, bin_minutes: int) -> int:
    """Index of the bin containing `minute` (floor)."""
    return (minute - day_start) // bin_minutes


def delay(slot_start: int, scheduled_arrival: int) -> int:
    return max(0, slot_start - scheduled_arrival)


def eligible(slot_start: int, bin_minutes: int, scheduled_arrival: int, max_delay: int) -> bool:
    """Not before the scheduled arrival (bin must end after it) and within the maximum delay."""
    return slot_start + bin_minutes > scheduled_arrival and delay(slot_start, scheduled_arrival) <= max_delay


def n_bins(day_start: int, bin_minutes: int, last_arrival: int, max_delay: int) -> int:
    """Bins run past day_end up to the latest arrival + max_delay."""
    return (last_arrival + max_delay - day_start) // bin_minutes + 1


def day_bins(day_start: int, day_end: int, bin_minutes: int) -> int:
    return -(-(day_end - day_start) // bin_minutes)


def is_reduced(event: CapacityEvent | None, runway_id: int, t: int, day_start: int, bin_minutes: int) -> bool:
    """A bin is reduced when it overlaps [start, end) on the event runway (partial overlap counts in full)."""
    if event is None or event.runway_id != runway_id:
        return False
    start = bin_start(t, day_start, bin_minutes)
    return start < event.end_time and start + bin_minutes > event.start_time


def capacity(rate: int, runway_id: int, t: int, day_start: int, bin_minutes: int, event: CapacityEvent | None) -> int:
    if is_reduced(event, runway_id, t, day_start, bin_minutes):
        return cap(event.reduced_rate, bin_minutes)  # type: ignore[union-attr]
    return cap(rate, bin_minutes)
