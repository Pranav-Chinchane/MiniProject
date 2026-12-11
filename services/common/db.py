"""The only way to open the database: foreign keys ON, WAL, busy timeout."""

from __future__ import annotations

import sqlite3
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path

from .config import ROOT, get_settings

SCHEMA = ROOT / "db" / "schema.sql"


def connect(path: Path | None = None) -> sqlite3.Connection:
    db_path = path or get_settings().db_path
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=5.0, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """All-or-nothing block: commits on success, rolls back on any error."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    else:
        conn.execute("COMMIT")


def init_db(path: Path | None = None) -> None:
    conn = connect(path)
    try:
        conn.executescript(SCHEMA.read_text(encoding="utf-8"))
    finally:
        conn.close()


@asynccontextmanager
async def db_lifespan(_app: object) -> AsyncIterator[None]:
    """FastAPI lifespan for services that own tables: create the schema and run the FK self-check."""
    init_db()
    conn = connect()
    try:
        assert_foreign_keys(conn)
    finally:
        conn.close()
    yield


def assert_foreign_keys(conn: sqlite3.Connection) -> None:
    """Startup self-check: a service refuses to run if FK enforcement is off."""
    if conn.execute("PRAGMA foreign_keys").fetchone()[0] != 1:
        raise RuntimeError("SQLite foreign keys are OFF; refusing to start.")
