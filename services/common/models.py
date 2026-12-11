"""Data contracts shared by all services. extra='forbid' everywhere;
lists are sorted by id when a model is built, so iteration order is always deterministic."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ------------------------------------------------------------------ scenario (E1)


class Airline(Strict):
    airline_id: int
    airline_code: str
    airline_name: str


class Runway(Strict):
    runway_id: int
    runway_name: str
    declared_rate: int = Field(gt=0)


class Flight(Strict):
    flight_id: int
    airline_id: int
    flight_number: str
    scheduled_arrival: int
    seats: int
    passengers: int
    historic: bool


class CapacityEvent(Strict):
    event_id: int
    runway_id: int
    start_time: int
    end_time: int
    reduced_rate: int = Field(ge=0)
    reason: str = ""


class ScenarioInput(Strict):
    n_flights: int = Field(ge=1, le=5000)
    n_airlines: int = Field(ge=1, le=52)
    n_runways: int = Field(ge=1, le=10)
    seed: int = Field(ge=0, le=2**31 - 1)
    load_factor: float = Field(default=0.85, gt=0, le=1)
    historic_share: float = Field(default=0.6, ge=0, le=1)
    bin_minutes: int = 15
    day_start: int = Field(default=360, ge=0, le=1439)
    day_end: int = Field(default=1320, ge=1, le=1440)

    @field_validator("bin_minutes")
    @classmethod
    def _bin_divides_hour(cls, v: int) -> int:
        if v <= 0 or 60 % v:
            raise ValueError("Must divide 60 evenly (5, 10, 15, 20, 30 or 60).")
        return v

    @field_validator("day_end")
    @classmethod
    def _end_after_start(cls, v: int, info) -> int:  # type: ignore[no-untyped-def]
        start = info.data.get("day_start")
        if start is not None and v <= start:
            raise ValueError("Must be after the day start.")
        return v


class EventInput(Strict):
    runway_id: int
    start_time: int
    end_time: int
    reduced_rate: int
    reason: str = Field(default="", max_length=120)


class ScenarioSummary(Strict):
    scenario_id: int
    seed: int
    n_flights: int
    n_airlines: int
    n_runways: int
    load_factor: float
    historic_share: float
    bin_minutes: int
    day_start: int
    day_end: int
    dataset_hash: str
    created_at: str
    identical_to: int | None
    event_count: int
    run_count: int
    total_passengers: int = 0
    hourly_arrivals: list[int] = Field(default_factory=list)  # arrivals per clock hour, day_start .. day_end


class Scenario(ScenarioSummary):
    airlines: list[Airline]
    runways: list[Runway]
    flights: list[Flight]
    events: list[CapacityEvent]

    @model_validator(mode="after")
    def _sorted(self) -> "Scenario":
        self.airlines.sort(key=lambda a: a.airline_id)
        self.runways.sort(key=lambda r: r.runway_id)
        self.flights.sort(key=lambda f: (f.scheduled_arrival, f.flight_number))
        self.events.sort(key=lambda e: e.event_id)
        return self


# ------------------------------------------------------------------ schedules


class ScheduleEntry(Strict):
    flight_id: int
    runway_id: int | None  # None = unassigned (RBS only)
    slot_start: int | None
    delay: int | None


def sort_entries(entries: list[ScheduleEntry]) -> list[ScheduleEntry]:
    return sorted(entries, key=lambda e: e.flight_id)


# ------------------------------------------------------------------ E2


class SolveRequest(Strict):
    scenario: Scenario
    max_delay: int = Field(gt=0)
    historic_weight: float = Field(ge=1)


class SolveResponse(Strict):
    status: Literal["OPTIMAL", "INFEASIBLE", "TIMEOUT"]
    objective: float | None
    entries: list[ScheduleEntry]
    runtime_ms: int
    reason: str | None = None


# ------------------------------------------------------------------ E3


class RationRequest(Strict):
    scenario: Scenario
    baseline: list[ScheduleEntry]
    event: CapacityEvent
    max_delay: int = Field(gt=0)
    fairness_tolerance: float = Field(ge=0, le=100)


class RationedSchedule(Strict):
    entries: list[ScheduleEntry]
    solver_status: str
    flags: list[str]
    runtime_ms: int


class RationResponse(Strict):
    affected_flight_ids: list[int]
    standard: RationedSchedule
    weighted: RationedSchedule
