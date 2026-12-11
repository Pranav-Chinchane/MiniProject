"""Start E1, E2, E3 (internal, 127.0.0.1 only) and E4 (public API). Ctrl+C stops all four.

    uv run python scripts/start_all.py
"""

from __future__ import annotations

import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVICES = [
    ("E1", "services.e1_scenario.app:app", 8001),
    ("E2", "services.e2_model.app:app", 8002),
    ("E3", "services.e3_rationing.app:app", 8003),
    ("E4", "services.e4_orchestrator.app:app", 8000),
]


def main() -> None:
    sys.stdout.reconfigure(line_buffering=True)  # type: ignore[attr-defined]  # show progress immediately
    if not (ROOT / ".env").exists():
        sys.exit("No .env yet. Run first:  uv run python scripts/init_env.py")
    subprocess.run([sys.executable, str(ROOT / "scripts" / "seed_users.py")], check=True, cwd=ROOT)

    procs = []
    for name, target, port in SERVICES:
        cmd = [sys.executable, "-m", "uvicorn", target, "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"]
        procs.append((name, port, subprocess.Popen(cmd, cwd=ROOT)))
    try:
        for name, port, proc in procs:
            for _ in range(60):
                try:
                    urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health" if name == "E4" else f"http://127.0.0.1:{port}/docs", timeout=1)
                    break
                except Exception:  # noqa: BLE001 - waiting for the server to come up
                    if proc.poll() is not None:
                        raise SystemExit(f"{name} exited during start-up (code {proc.returncode}).")
                    time.sleep(0.5)
            print(f"  {name} ready on http://127.0.0.1:{port}")
        print("\nAll engines running. Frontend: cd frontend && npm run dev  ->  http://localhost:5173")
        print("Press Ctrl+C to stop.")
        while all(p.poll() is None for _, _, p in procs):
            time.sleep(1)
        print("A service stopped unexpectedly; shutting the rest down.")
    except KeyboardInterrupt:
        pass
    finally:
        for _, _, p in procs:
            p.terminate()
        for _, _, p in procs:
            try:
                p.wait(timeout=10)
            except subprocess.TimeoutExpired:
                p.kill()


if __name__ == "__main__":
    main()
