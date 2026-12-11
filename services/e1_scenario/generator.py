"""E1 seeded generator. One random.Random(seed), used in a fixed order, so the same
inputs always give the same dataset. Values are modelling assumptions."""

from __future__ import annotations

import hashlib
import json
import random
from dataclasses import asdict, dataclass

from ..common.models import ScenarioInput

RATES = (24, 30, 36)  # declared arrivals per hour
SEAT_CLASSES = ((0.30, 50, 90), (0.55, 150, 190), (0.15, 250, 350))  # (share, min, max): regional, narrow, wide


@dataclass(frozen=True)
class GenAirline:
    code: str
    name: str


@dataclass(frozen=True)
class GenRunway:
    name: str
    declared_rate: int


@dataclass(frozen=True)
class GenFlight:
    airline_index: int
    flight_number: str
    scheduled_arrival: int
    seats: int
    passengers: int
    historic: bool


@dataclass(frozen=True)
class GeneratedScenario:
    airlines: list[GenAirline]
    runways: list[GenRunway]
    flights: list[GenFlight]
    dataset_hash: str


def airline_code(i: int) -> str:
    return ("X" if i < 26 else "Y") + chr(ord("A") + i % 26)


def _seats(rng: random.Random) -> int:
    u = rng.random()
    acc = 0.0
    for share, lo, hi in SEAT_CLASSES:
        acc += share
        if u < acc:
            return rng.randint(lo, hi)
    _, lo, hi = SEAT_CLASSES[-1]
    return rng.randint(lo, hi)


def generate(inp: ScenarioInput) -> GeneratedScenario:
    rng = random.Random(inp.seed)
    span = inp.day_end - inp.day_start
    peaks = (inp.day_start + 0.15 * span, inp.day_start + 0.75 * span)  # morning and evening banks

    airlines = [GenAirline(airline_code(i), f"Airline {airline_code(i)}") for i in range(inp.n_airlines)]
    runways = [GenRunway(f"RW{i + 1:02d}", rng.choice(RATES)) for i in range(inp.n_runways)]

    counters = [100] * inp.n_airlines
    flights: list[GenFlight] = []
    for _ in range(inp.n_flights):
        u = rng.random()
        if u < 0.4:
            t = rng.gauss(peaks[0], 50)
        elif u < 0.8:
            t = rng.gauss(peaks[1], 50)
        else:
            t = inp.day_start + rng.random() * span
        arrival = min(inp.day_end - 1, max(inp.day_start, round(t)))
        seats = _seats(rng)
        a = rng.randrange(inp.n_airlines)
        counters[a] += 1
        flights.append(
            GenFlight(
                airline_index=a,
                flight_number=f"{airlines[a].code}{counters[a]}",
                scheduled_arrival=arrival,
                seats=seats,
                passengers=round(seats * inp.load_factor),
                historic=rng.random() < inp.historic_share,
            )
        )
    flights.sort(key=lambda f: (f.scheduled_arrival, f.flight_number))

    canonical = json.dumps(
        {"airlines": [asdict(a) for a in airlines], "runways": [asdict(r) for r in runways], "flights": [asdict(f) for f in flights]},
        sort_keys=True,
        separators=(",", ":"),
    )
    return GeneratedScenario(airlines, runways, flights, hashlib.sha256(canonical.encode()).hexdigest())
