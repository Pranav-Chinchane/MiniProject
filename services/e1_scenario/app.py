"""E1 - Synthetic Scenario Generation & Integrity Engine (owner: Ayaan). Internal, port 8001."""

from __future__ import annotations

import sqlite3

from fastapi import Depends, FastAPI, HTTPException, Response

from ..common.db import connect, db_lifespan
from ..common.models import EventInput, Scenario, ScenarioInput, ScenarioSummary
from ..common.service_auth import field_errors, require_service_key
from . import repo
from .generator import generate

app = FastAPI(title="E1 Scenario Engine", dependencies=[Depends(require_service_key)], lifespan=db_lifespan)


def db():
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "engine": "E1"}


@app.post("/scenarios", response_model=ScenarioSummary)
def create_scenario(inp: ScenarioInput, conn: sqlite3.Connection = Depends(db)) -> ScenarioSummary:
    gen = generate(inp)
    try:
        sid = repo.insert_scenario(conn, inp, gen)
    except sqlite3.IntegrityError as exc:  # rolled back, 0 rows written
        raise HTTPException(status_code=422, detail=f"Integrity rule broken, nothing was saved: {exc}") from exc
    scenario = repo.get_scenario(conn, sid)
    assert scenario is not None
    return ScenarioSummary(**scenario.model_dump(include=set(ScenarioSummary.model_fields)))


@app.get("/scenarios", response_model=list[ScenarioSummary])
def list_scenarios(conn: sqlite3.Connection = Depends(db)) -> list[ScenarioSummary]:
    return repo.list_scenarios(conn)


@app.get("/scenarios/{sid}", response_model=Scenario)
def get_scenario(sid: int, conn: sqlite3.Connection = Depends(db)) -> Scenario:
    s = repo.get_scenario(conn, sid)
    if s is None:
        raise HTTPException(status_code=404, detail="Scenario not found")
    return s


@app.delete("/scenarios/{sid}", status_code=204, response_class=Response)
def delete_scenario(sid: int, conn: sqlite3.Connection = Depends(db)) -> Response:
    if not repo.delete_scenario(conn, sid):
        raise HTTPException(status_code=404, detail="Scenario not found")
    return Response(status_code=204)


@app.post("/scenarios/{sid}/events", response_model=Scenario)
def add_event(sid: int, e: EventInput, conn: sqlite3.Connection = Depends(db)) -> Scenario:
    s = repo.get_scenario(conn, sid)
    if s is None:
        raise HTTPException(status_code=404, detail="Scenario not found")
    # UC-03 exception flows.
    errors: dict[str, str] = {}
    runway = next((r for r in s.runways if r.runway_id == e.runway_id), None)
    if runway is None:
        errors["runway_id"] = "Choose a runway from this scenario."
    if not (s.day_start <= e.start_time < s.day_end):
        errors["start_time"] = "Must be inside the operating day."
    if e.end_time <= e.start_time:
        errors["end_time"] = "Must be after the start time."
    elif e.end_time > s.day_end:
        errors["end_time"] = "Must be inside the operating day."
    if e.reduced_rate < 0:
        errors["reduced_rate"] = "Must be 0 or above (0 closes the runway)."
    elif runway is not None and e.reduced_rate > runway.declared_rate:
        errors["reduced_rate"] = f"Cannot be above the declared rate ({runway.declared_rate}/h)."
    if errors:
        raise field_errors(errors)
    try:
        repo.add_event(conn, sid, e)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=422, detail=f"Integrity rule broken, nothing was saved: {exc}") from exc
    updated = repo.get_scenario(conn, sid)
    assert updated is not None
    return updated
