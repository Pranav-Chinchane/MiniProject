"""Airline share shift (FR-07), shared by E3 (constraint check) and E4 (metric)."""

from __future__ import annotations


def share_shift(std_per_airline: dict[int, int], wgt_per_airline: dict[int, int], airline_ids: list[int]) -> float:
    """Largest change, in percentage points, in any airline's share of delay minutes (weighted vs standard),
    over the affected, assigned flights. If either method has zero total delay the shift is 0: with no
    delay to share there is nothing to shift (agrees with the E3 constraint, which allows it)."""
    ts, tw = sum(std_per_airline.values()), sum(wgt_per_airline.values())
    if ts == 0 or tw == 0:
        return 0.0
    worst = 0.0
    for a in airline_ids:
        worst = max(worst, abs(wgt_per_airline.get(a, 0) / tw - std_per_airline.get(a, 0) / ts) * 100)
    return round(worst, 4)
