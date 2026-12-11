"""E4 - Run Orchestration & Evaluation Engine (owner: Sumit). The only public service, port 8000.

Default-deny: every /api route needs a valid token except login. Write routes live in a separate router
that carries the coordinator role check once for the whole group."""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Response
from pydantic import BaseModel

from ..common.db import connect, db_lifespan, transaction
from ..common.models import EventInput, ScenarioInput
from . import engines, runs
from .auth import User, authenticate, current_user, issue_token, require_coordinator

app = FastAPI(title="E4 Run Orchestration & Evaluation", lifespan=db_lifespan)


def db():
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


def _forward(res) -> object:  # type: ignore[no-untyped-def]
    """Pass E1's 4xx answers (404, 422 with field errors) straight through to the browser."""
    if res.status_code >= 400:
        try:
            detail = res.json().get("detail")
        except ValueError:
            detail = None
        raise HTTPException(status_code=res.status_code, detail=detail or "Request failed")
    return None if res.status_code == 204 else res.json()


def _e1(method: str, path: str, json: object | None = None) -> object:
    try:
        return _forward(engines.call("e1", method, path, json))
    except engines.EngineError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


# ------------------------------------------------------------------ public

public = APIRouter(prefix="/api")


class LoginBody(BaseModel):
    username: str
    password: str


@public.post("/auth/login")
def login(body: LoginBody, conn: sqlite3.Connection = Depends(db)) -> dict:
    user = authenticate(conn, body.username.strip(), body.password)
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    return {"access_token": issue_token(user), "username": user.username, "role": user.role}


@public.get("/health")
def health() -> dict:
    return {"status": "ok", "engine": "E4"}


# ------------------------------------------------------------------ any logged-in user (read only)

read = APIRouter(prefix="/api", dependencies=[Depends(current_user)])


@read.get("/auth/me")
def me(user: User = Depends(current_user)) -> User:
    return user


@read.get("/scenarios")
def list_scenarios() -> object:
    return _e1("GET", "/scenarios")


@read.get("/scenarios/{sid}")
def get_scenario(sid: int) -> object:
    return _e1("GET", f"/scenarios/{sid}")


@read.get("/runs")
def list_runs(conn: sqlite3.Connection = Depends(db)) -> list[dict]:
    return runs.list_runs(conn)


@read.get("/runs/{run_id}")
def get_run(run_id: int, conn: sqlite3.Connection = Depends(db)) -> dict:
    return runs.get_run(conn, run_id)


# ------------------------------------------------------------------ slot coordinator only

write = APIRouter(prefix="/api", dependencies=[Depends(require_coordinator)])


@write.post("/scenarios")
def create_scenario(inp: ScenarioInput) -> object:
    return _e1("POST", "/scenarios", inp.model_dump())


@write.delete("/scenarios/{sid}", status_code=204, response_class=Response)
def delete_scenario(sid: int, confirm: bool = Query(default=False), conn: sqlite3.Connection = Depends(db)) -> Response:
    n = conn.execute("SELECT COUNT(*) FROM run WHERE scenario_id = ?", (sid,)).fetchone()[0]
    if n and not confirm:
        raise HTTPException(status_code=409, detail=f"{n} stored runs would be deleted too. Repeat with confirm=true.")
    _e1("DELETE", f"/scenarios/{sid}")
    return Response(status_code=204)


@write.post("/scenarios/{sid}/events")
def add_event(sid: int, e: EventInput) -> object:
    return _e1("POST", f"/scenarios/{sid}/events", e.model_dump())


@write.post("/runs")
def create_run(inp: runs.RunInput, user: User = Depends(require_coordinator), conn: sqlite3.Connection = Depends(db)) -> dict:
    try:
        run_id = runs.execute(conn, user.username, inp)
    except engines.EngineError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return runs.get_run(conn, run_id)


@write.post("/runs/{run_id}/rerun")
def rerun(run_id: int, user: User = Depends(require_coordinator), conn: sqlite3.Connection = Depends(db)) -> dict:
    row = conn.execute("SELECT * FROM run WHERE run_id = ?", (run_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Run not found")
    inp = runs.RunInput(scenario_id=row["scenario_id"], event_id=row["event_id"], max_delay=row["max_delay"],
                        fairness_tolerance=row["fairness_tolerance"], historic_weight=row["historic_weight"])
    try:
        new_id = runs.execute(conn, user.username, inp, rerun_of=run_id)
    except HTTPException as exc:
        if exc.status_code == 404:
            raise HTTPException(status_code=404, detail="Run not found") from exc
        raise
    same = runs.fingerprint(conn, run_id) == runs.fingerprint(conn, new_id)
    with transaction(conn):
        conn.execute("UPDATE run SET reproducible = ? WHERE run_id = ?", (int(same), new_id))
    return runs.get_run(conn, new_id)


app.include_router(public)
app.include_router(read)
app.include_router(write)
