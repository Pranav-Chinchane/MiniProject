"""Settings from the repo-root .env (created by scripts/init_env.py). Services refuse to start without secrets."""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REQUIRED = ("JWT_SECRET", "SERVICE_KEY")


def _read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip()
    return values


@dataclass(frozen=True)
class Settings:
    jwt_secret: str
    service_key: str
    db_path: Path
    token_minutes: int
    e1_url: str
    e2_url: str
    e3_url: str


@lru_cache
def get_settings() -> Settings:
    env = _read_env_file(ROOT / ".env")
    # Real environment variables win (tests use this to point at a temporary database).
    for key in (*REQUIRED, "DB_PATH", "TOKEN_MINUTES", "E1_URL", "E2_URL", "E3_URL"):
        if key in os.environ:
            env[key] = os.environ[key]
    missing = [k for k in REQUIRED if not env.get(k) or env.get(k) == "change-me"]
    if missing:
        raise RuntimeError(f"Missing secrets {missing}. Run: uv run python scripts/init_env.py")
    db_path = Path(env.get("DB_PATH", "data/app.db"))
    if not db_path.is_absolute():
        db_path = ROOT / db_path
    return Settings(
        jwt_secret=env["JWT_SECRET"],
        service_key=env["SERVICE_KEY"],
        db_path=db_path,
        token_minutes=int(env.get("TOKEN_MINUTES", "60")),
        e1_url=env.get("E1_URL", "http://127.0.0.1:8001"),
        e2_url=env.get("E2_URL", "http://127.0.0.1:8002"),
        e3_url=env.get("E3_URL", "http://127.0.0.1:8003"),
    )
