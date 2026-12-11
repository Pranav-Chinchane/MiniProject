"""Load demo data through the real API (engines must be running): the NFR-01 demo scenario
(200 flights, 2 runways, seed 42), two capacity-drop events and one Run All.

    uv run python scripts/demo_data.py
"""

from __future__ import annotations

import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services.common.config import ROOT, _read_env_file  # noqa: E402

API = "http://127.0.0.1:8000/api"


def main() -> None:
    env = _read_env_file(ROOT / ".env")
    with httpx.Client(base_url=API, timeout=90) as c:
        tok = c.post("/auth/login", json={"username": "coordinator", "password": env["SEED_COORDINATOR_PASSWORD"]})
        tok.raise_for_status()
        c.headers["Authorization"] = f"Bearer {tok.json()['access_token']}"
        s = c.post("/scenarios", json={"n_flights": 200, "n_airlines": 5, "n_runways": 2, "seed": 42}).json()
        sid = s["scenario_id"]
        rw = c.get(f"/scenarios/{sid}").json()["runways"]
        peak = 360 + 144 // 15 * 15  # morning bank, on the bin grid
        e1 = c.post(f"/scenarios/{sid}/events", json={"runway_id": rw[0]["runway_id"], "start_time": peak - 30, "end_time": peak + 30,
                                                      "reduced_rate": 0, "reason": "Runway inspection (closure)"}).json()["events"][-1]
        c.post(f"/scenarios/{sid}/events", json={"runway_id": rw[1]["runway_id"], "start_time": peak - 30, "end_time": peak + 90,
                                                 "reduced_rate": 12, "reason": "Low visibility"})
        run = c.post("/runs", json={"scenario_id": sid, "event_id": e1["event_id"], "max_delay": 120, "fairness_tolerance": 5, "historic_weight": 3}).json()
        w = run["schedules"][-1]["metrics"] if run["schedules"] else None
        print(f"Scenario #{sid}, run #{run['run_id']}: {run['status']}")
        if w:
            print(f"  weighted RBS: {w['total_passenger_delay']} pax-min, share shift {w['airline_share_shift']} pp")


if __name__ == "__main__":
    main()
