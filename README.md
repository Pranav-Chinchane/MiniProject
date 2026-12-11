# Flight Scheduling and Resource Allocation System

Team 13 · Theme 03 (Constraint-based timetable scheduling) · Guide: Prof. Vidya Handur

Compares standard Ration-by-Schedule (RBS) with passenger-weighted RBS after a runway capacity drop, on synthetic single-airport data.

| Engine | Owner | What it does | Code |
|---|---|---|---|
| E1 Scenario (DBMS) | Ayaan | Seeded synthetic scenarios, integrity rules, SQLite storage | `services/e1_scenario/` |
| E2 Integer program (DMS) | Abhay | Baseline schedule, SCIP via OR-Tools | `services/e2_model/` |
| E3 Rationing (DAA) | Pranav | Standard RBS, Hungarian, airline-share constraint | `services/e3_rationing/` |
| E4 Orchestration (WT) | Sumit | Login and roles, Run All, verifier, metrics, run storage | `services/e4_orchestrator/` |

## Run it (Windows, from the repo root)

Needs Python 3.12 (the `py` launcher), Node 20+ and [uv](https://docs.astral.sh/uv/) (`py -3.12 -m pip install --user uv`).

```powershell
py -3.12 -m uv sync                                  # Python environment from uv.lock
py -3.12 -m uv run python scripts/init_env.py        # .env with random secrets; prints the two logins
py -3.12 -m uv run python scripts/start_all.py       # E1-E4 on ports 8000-8003 (Ctrl+C stops all)
```

In a second terminal:

```powershell
cd frontend
npm ci
npm run dev                                          # http://localhost:5173
```

Optional demo data (engines must be running): `py -3.12 -m uv run python scripts/demo_data.py`

Logins: `coordinator` (Slot Coordinator, full access) and `scheduler` (Airline Scheduler, view only). Passwords are in `.env`, which git ignores.

Frontend without a backend (fake data, for UI work only): `npm run dev:mock`.

## Tests

```powershell
py -3.12 -m uv run pytest
```

104 tests cover seed reproducibility, integrity rollback, brute-force optimum on 6-flight instances, arrival order, the 10-affected / 6-slot shortfall, weighted ≤ standard, share shift ≤ tolerance, injected verifier violations, 401/403 on every protected route, Run All timing and re-run reproducibility.

## Layout

```
services/common/   shared contracts (models.py), slot maths (slots.py), fairness, DB helper, config
services/e1..e4/   one FastAPI app per engine; E1-E3 are internal (service key), E4 is the public API
db/schema.sql      relational schema
frontend/          React + Vite: landing page, console, dashboard
scripts/           init_env, seed_users, start_all, demo_data
tests/             pytest suite
```
