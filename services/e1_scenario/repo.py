"""E1 storage: scenarios, airlines, runways, flights and capacity-drop events (relational, transactional)."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

from ..common.db import transaction
from ..common.models import Airline, CapacityEvent, EventInput, Flight, Runway, Scenario, ScenarioInput, ScenarioSummary
from .generator import GeneratedScenario

SUMMARY_SQL = """
SELECT s.*,
       (SELECT MIN(o.scenario_id) FROM scenario o
         WHERE o.dataset_hash = s.dataset_hash AND o.bin_minutes = s.bin_minutes
           AND o.day_start = s.day_start AND o.day_end = s.day_end AND o.scenario_id < s.scenario_id) AS identical_to,
       (SELECT COUNT(*) FROM capacity_event e WHERE e.scenario_id = s.scenario_id) AS event_count,
       (SELECT COUNT(*) FROM run r WHERE r.scenario_id = s.scenario_id) AS run_count
FROM scenario s
"""


PROFILE_SQL = """
SELECT scenario_id, scheduled_arrival / 60 AS hour, COUNT(*) AS n, SUM(passengers) AS pax
FROM flight {where} GROUP BY scenario_id, hour
"""


def _profiles(conn: sqlite3.Connection, sid: int | None = None) -> dict[int, tuple[dict[int, int], int]]:
    """Per scenario: arrivals per clock hour and total passengers, for the console's previews."""
    where, args = ("WHERE scenario_id = ?", (sid,)) if sid is not None else ("", ())
    out: dict[int, tuple[dict[int, int], int]] = {}
    for r in conn.execute(PROFILE_SQL.format(where=where), args):
        hours, pax = out.setdefault(r["scenario_id"], ({}, 0))
        hours[r["hour"]] = r["n"]
        out[r["scenario_id"]] = (hours, pax + r["pax"])
    return out


def _summary(row: sqlite3.Row, profiles: dict[int, tuple[dict[int, int], int]]) -> ScenarioSummary:
    base = {k: row[k] for k in ScenarioSummary.model_fields if k not in ("total_passengers", "hourly_arrivals")}
    hours, pax = profiles.get(row["scenario_id"], ({}, 0))
    first, last = row["day_start"] // 60, (row["day_end"] - 1) // 60
    return ScenarioSummary(**base, total_passengers=pax, hourly_arrivals=[hours.get(h, 0) for h in range(first, last + 1)])


def insert_scenario(conn: sqlite3.Connection, inp: ScenarioInput, gen: GeneratedScenario) -> int:
    """Whole scenario in one transaction: any integrity error rolls back and 0 rows are written."""
    with transaction(conn):
        cur = conn.execute(
            """INSERT INTO scenario (seed, n_flights, n_airlines, n_runways, load_factor, historic_share,
                                     bin_minutes, day_start, day_end, dataset_hash, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (inp.seed, inp.n_flights, inp.n_airlines, inp.n_runways, inp.load_factor, inp.historic_share,
             inp.bin_minutes, inp.day_start, inp.day_end, gen.dataset_hash, datetime.now(timezone.utc).isoformat()),
        )
        sid = cur.lastrowid
        airline_ids = [
            conn.execute("INSERT INTO airline (scenario_id, airline_code, airline_name) VALUES (?,?,?)", (sid, a.code, a.name)).lastrowid
            for a in gen.airlines
        ]
        for r in gen.runways:
            conn.execute("INSERT INTO runway (scenario_id, runway_name, declared_rate) VALUES (?,?,?)", (sid, r.name, r.declared_rate))
        conn.executemany(
            """INSERT INTO flight (scenario_id, airline_id, flight_number, scheduled_arrival, seats, passengers, historic)
               VALUES (?,?,?,?,?,?,?)""",
            [(sid, airline_ids[f.airline_index], f.flight_number, f.scheduled_arrival, f.seats, f.passengers, int(f.historic)) for f in gen.flights],
        )
    return int(sid)  # type: ignore[arg-type]


def list_scenarios(conn: sqlite3.Connection) -> list[ScenarioSummary]:
    profiles = _profiles(conn)
    return [_summary(r, profiles) for r in conn.execute(SUMMARY_SQL + " ORDER BY s.scenario_id DESC")]


def get_scenario(conn: sqlite3.Connection, sid: int) -> Scenario | None:
    row = conn.execute(SUMMARY_SQL + " WHERE s.scenario_id = ?", (sid,)).fetchone()
    if row is None:
        return None
    q = lambda sql: conn.execute(sql, (sid,)).fetchall()  # noqa: E731
    return Scenario(
        **_summary(row, _profiles(conn, sid)).model_dump(),
        airlines=[Airline(**dict(r)) for r in q("SELECT airline_id, airline_code, airline_name FROM airline WHERE scenario_id=?")],
        runways=[Runway(**dict(r)) for r in q("SELECT runway_id, runway_name, declared_rate FROM runway WHERE scenario_id=?")],
        flights=[
            Flight(**{**dict(r), "historic": bool(r["historic"])})
            for r in q("SELECT flight_id, airline_id, flight_number, scheduled_arrival, seats, passengers, historic FROM flight WHERE scenario_id=?")
        ],
        events=[
            CapacityEvent(**dict(r))
            for r in q("SELECT event_id, runway_id, start_time, end_time, reduced_rate, reason FROM capacity_event WHERE scenario_id=?")
        ],
    )


def add_event(conn: sqlite3.Connection, sid: int, e: EventInput) -> int:
    with transaction(conn):
        cur = conn.execute(
            "INSERT INTO capacity_event (scenario_id, runway_id, start_time, end_time, reduced_rate, reason) VALUES (?,?,?,?,?,?)",
            (sid, e.runway_id, e.start_time, e.end_time, e.reduced_rate, e.reason.strip()),
        )
    return int(cur.lastrowid)  # type: ignore[arg-type]


def delete_scenario(conn: sqlite3.Connection, sid: int) -> bool:
    with transaction(conn):
        cur = conn.execute("DELETE FROM scenario WHERE scenario_id = ?", (sid,))
    return cur.rowcount > 0
