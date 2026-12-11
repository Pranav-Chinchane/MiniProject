"""Run All (UC-04): E1 scenario -> E2 baseline -> E3 rationing -> verify -> metrics -> store, in one transaction."""

from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass, field
from datetime import datetime, timezone

from fastapi import HTTPException
from pydantic import BaseModel, Field

from ..common.db import transaction
from ..common.models import CapacityEvent, RationRequest, RationResponse, Scenario, ScheduleEntry, SolveRequest, SolveResponse
from ..common.service_auth import field_error
from . import engines, metrics
from .verifier import verify


class RunInput(BaseModel):
    scenario_id: int
    event_id: int | None = None
    max_delay: int = Field(default=120, gt=0, le=1440)
    fairness_tolerance: float = Field(default=5, ge=0, le=100)
    historic_weight: float = Field(default=3, ge=1, le=100)


@dataclass
class Produced:
    method: str
    entries: list[ScheduleEntry]
    solver_status: str
    flags: list[str]
    runtime_ms: int


@dataclass
class Outcome:
    status: str = "COMPLETED"
    reason: str | None = None
    affected: list[int] = field(default_factory=list)
    schedules: list[Produced] = field(default_factory=list)


def fetch_scenario(scenario_id: int) -> Scenario:
    res = engines.call("e1", "GET", f"/scenarios/{scenario_id}")
    if res.status_code == 404:
        raise HTTPException(status_code=404, detail="Scenario not found")
    res.raise_for_status()
    return Scenario.model_validate(res.json())


def _produce(scenario: Scenario, event: CapacityEvent | None, inp: RunInput) -> Outcome:
    out = Outcome()
    try:
        r2 = engines.call("e2", "POST", "/solve", SolveRequest(scenario=scenario, max_delay=inp.max_delay, historic_weight=inp.historic_weight).model_dump(mode="json"))
        if r2.status_code != 200:
            return Outcome("FAILED", f"E2 rejected the request (HTTP {r2.status_code}).")
        sol = SolveResponse.model_validate(r2.json())
        if sol.status == "INFEASIBLE":
            return Outcome("FAILED", f"Baseline infeasible: {sol.reason}")
        if sol.status == "TIMEOUT":
            return Outcome("FAILED", f"Baseline timeout: {sol.reason}")
        out.schedules.append(Produced("BASELINE", sol.entries, "OPTIMAL", [], sol.runtime_ms))
        if event is None:
            out.status, out.reason = "BASELINE_ONLY", "RBS needs a capacity-drop event. Only the baseline was run."
            return out
        req = RationRequest(scenario=scenario, baseline=sol.entries, event=event, max_delay=inp.max_delay, fairness_tolerance=inp.fairness_tolerance)
        r3 = engines.call("e3", "POST", "/ration", req.model_dump(mode="json"))
        if r3.status_code != 200:
            out.status, out.reason = "FAILED", f"E3 rejected the request (HTTP {r3.status_code})."
            return out
        rr = RationResponse.model_validate(r3.json())
        out.affected = rr.affected_flight_ids
        out.schedules.append(Produced("STANDARD_RBS", rr.standard.entries, rr.standard.solver_status, rr.standard.flags, rr.standard.runtime_ms))
        out.schedules.append(Produced("WEIGHTED_RBS", rr.weighted.entries, rr.weighted.solver_status, rr.weighted.flags, rr.weighted.runtime_ms))
        return out
    except engines.EngineError as exc:
        out.status, out.reason = "FAILED", str(exc)
        return out


def execute(conn: sqlite3.Connection, username: str, inp: RunInput, rerun_of: int | None = None) -> int:
    scenario = fetch_scenario(inp.scenario_id)
    event = None
    if inp.event_id is not None:
        event = next((e for e in scenario.events if e.event_id == inp.event_id), None)
        if event is None:
            raise field_error("event_id", "This event is not in the chosen scenario.")
    out = _produce(scenario, event, inp)

    std = next((p for p in out.schedules if p.method == "STANDARD_RBS"), None)
    wgt = next((p for p in out.schedules if p.method == "WEIGHTED_RBS"), None)
    affected = set(out.affected)

    with transaction(conn):
        run_id = conn.execute(
            """INSERT INTO run (username, scenario_id, event_id, rerun_of, seed, max_delay, fairness_tolerance, historic_weight,
                                status, failure_reason, affected_flight_ids, created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (username, scenario.scenario_id, inp.event_id, rerun_of, scenario.seed, inp.max_delay, inp.fairness_tolerance,
             inp.historic_weight, out.status, out.reason, json.dumps(sorted(affected)), datetime.now(timezone.utc).isoformat()),
        ).lastrowid
        for p in out.schedules:
            is_rbs = p.method != "BASELINE"
            sched_event = event if is_rbs else None
            violations = verify(scenario, p.entries, inp.max_delay, sched_event, allow_unassigned=is_rbs)
            m = metrics.compute(scenario, p.entries, sched_event, p.runtime_ms)
            if p.method == "WEIGHTED_RBS" and std is not None and wgt is not None:
                m.airline_share_shift = metrics.airline_share_shift(scenario, std.entries, wgt.entries, affected)
            sid = conn.execute(
                "INSERT INTO schedule (run_id, method, is_valid, solver_status, flags) VALUES (?,?,?,?,?)",
                (run_id, p.method, int(not violations), p.solver_status, json.dumps(p.flags)),
            ).lastrowid
            conn.executemany(
                "INSERT INTO schedule_entry (schedule_id, flight_id, runway_id, slot_start, delay) VALUES (?,?,?,?,?)",
                [(sid, e.flight_id, e.runway_id, e.slot_start, e.delay) for e in p.entries],
            )
            conn.executemany(
                "INSERT INTO violation (schedule_id, rule_code, flight_id, runway_id, detail) VALUES (?,?,?,?,?)",
                [(sid, v.rule_code, v.flight_id, v.runway_id, v.detail) for v in violations],
            )
            conn.execute(
                """INSERT INTO metrics (schedule_id, total_flight_delay, total_passenger_delay, max_flight_delay, runway_utilization,
                                        runtime_ms, airline_share_shift, unassigned_count, unassigned_passengers)
                   VALUES (?,?,?,?,?,?,?,?,?)""",
                (sid, m.total_flight_delay, m.total_passenger_delay, m.max_flight_delay, m.runway_utilization, m.runtime_ms,
                 m.airline_share_shift, m.unassigned_count, m.unassigned_passengers),
            )
            conn.executemany(
                "INSERT INTO metrics_airline_delay (schedule_id, airline_id, flight_delay) VALUES (?,?,?)",
                [(sid, a, d) for a, d in sorted(m.delay_per_airline.items())],
            )
    return int(run_id)  # type: ignore[arg-type]


# ------------------------------------------------------------------ reading runs

RUN_FIELDS = ("run_id", "scenario_id", "event_id", "username", "seed", "max_delay", "fairness_tolerance", "historic_weight",
              "status", "failure_reason", "rerun_of", "reproducible", "created_at")


def _summary(row: sqlite3.Row) -> dict:
    d = {k: row[k] for k in RUN_FIELDS}
    d["reproducible"] = None if d["reproducible"] is None else bool(d["reproducible"])
    return d


LIST_METRICS_SQL = """
SELECT s.run_id, s.method, m.total_passenger_delay, m.total_flight_delay, m.airline_share_shift, m.runtime_ms
FROM schedule s JOIN metrics m ON m.schedule_id = s.schedule_id
"""


def list_runs(conn: sqlite3.Connection) -> list[dict]:
    """Run summaries plus the headline numbers the history page charts (no schedules, so it stays light)."""
    per_run: dict[int, dict] = {}
    for r in conn.execute(LIST_METRICS_SQL):
        d = per_run.setdefault(r["run_id"], {"runtime_ms": 0})
        d["runtime_ms"] += r["runtime_ms"]
        if r["method"] == "STANDARD_RBS":
            d["std_passenger_delay"] = r["total_passenger_delay"]
            d["std_flight_delay"] = r["total_flight_delay"]
        elif r["method"] == "WEIGHTED_RBS":
            d["wgt_passenger_delay"] = r["total_passenger_delay"]
            d["wgt_flight_delay"] = r["total_flight_delay"]
            d["share_shift"] = r["airline_share_shift"]
    keys = ("std_passenger_delay", "wgt_passenger_delay", "std_flight_delay", "wgt_flight_delay", "share_shift", "runtime_ms")
    out = []
    for row in conn.execute("SELECT * FROM run ORDER BY run_id DESC"):
        m = per_run.get(row["run_id"], {})
        out.append({**_summary(row), **{k: m.get(k) for k in keys}})
    return out


def load_schedules(conn: sqlite3.Connection, run_id: int) -> list[dict]:
    order = {"BASELINE": 0, "STANDARD_RBS": 1, "WEIGHTED_RBS": 2}
    out = []
    for s in conn.execute("SELECT * FROM schedule WHERE run_id = ?", (run_id,)):
        sid = s["schedule_id"]
        m = conn.execute("SELECT * FROM metrics WHERE schedule_id = ?", (sid,)).fetchone()
        metrics_json = None
        if m is not None:
            metrics_json = {k: m[k] for k in m.keys() if k != "schedule_id"}
            metrics_json["delay_per_airline"] = [
                {"airline_id": r["airline_id"], "flight_delay": r["flight_delay"]}
                for r in conn.execute("SELECT airline_id, flight_delay FROM metrics_airline_delay WHERE schedule_id=? ORDER BY airline_id", (sid,))
            ]
        out.append({
            "schedule_id": sid,
            "method": s["method"],
            "is_valid": bool(s["is_valid"]),
            "solver_status": s["solver_status"],
            "flags": json.loads(s["flags"]),
            "entries": [dict(r) for r in conn.execute(
                "SELECT flight_id, runway_id, slot_start, delay FROM schedule_entry WHERE schedule_id=? ORDER BY flight_id", (sid,))],
            "violations": [dict(r) for r in conn.execute(
                "SELECT rule_code, flight_id, runway_id, detail FROM violation WHERE schedule_id=? ORDER BY violation_id", (sid,))],
            "metrics": metrics_json,
        })
    return sorted(out, key=lambda x: order[x["method"]])


def get_run(conn: sqlite3.Connection, run_id: int) -> dict:
    row = conn.execute("SELECT * FROM run WHERE run_id = ?", (run_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Run not found")
    try:
        scenario = fetch_scenario(row["scenario_id"])
    except HTTPException:
        raise HTTPException(status_code=404, detail="Run not found") from None
    event = next((e for e in scenario.events if e.event_id == row["event_id"]), None)
    return {
        **_summary(row),
        "scenario": scenario.model_dump(mode="json"),
        "event": event.model_dump(mode="json") if event else None,
        "affected_flight_ids": json.loads(row["affected_flight_ids"]),
        "schedules": load_schedules(conn, run_id),
    }


def fingerprint(conn: sqlite3.Connection, run_id: int) -> str:
    """Everything that must be identical on a re-run (NFR-02): status, schedules, violations, metrics without runtime."""
    row = conn.execute("SELECT status, failure_reason, affected_flight_ids FROM run WHERE run_id=?", (run_id,)).fetchone()
    scheds = load_schedules(conn, run_id)
    for s in scheds:
        s.pop("schedule_id")
        if s["metrics"]:
            s["metrics"].pop("runtime_ms")
    return json.dumps({"status": row["status"], "reason": row["failure_reason"], "affected": row["affected_flight_ids"], "schedules": scheds}, sort_keys=True)
