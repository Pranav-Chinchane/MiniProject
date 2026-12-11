"""Login, JWT and role checks (FR-08, NFR-04). Passwords are stored only as bcrypt hashes."""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Literal

import bcrypt
import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from ..common.config import get_settings

Role = Literal["COORDINATOR", "AIRLINE_SCHEDULER"]
_bearer = HTTPBearer(auto_error=False)


class User(BaseModel):
    username: str
    role: Role


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), password_hash.encode())
    except ValueError:
        return False


def authenticate(conn: sqlite3.Connection, username: str, password: str) -> User | None:
    row = conn.execute("SELECT username, password_hash, role FROM user_account WHERE username = ?", (username,)).fetchone()
    if row is None or not verify_password(password, row["password_hash"]):
        return None
    return User(username=row["username"], role=row["role"])


def issue_token(user: User) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {"sub": user.username, "role": user.role, "iat": now, "exp": now + timedelta(minutes=s.token_minutes)}
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256")


def current_user(creds: HTTPAuthorizationCredentials | None = Depends(_bearer)) -> User:
    """Missing, wrong or expired token -> 401 (NFR-04)."""
    if creds is None or creds.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Not logged in", headers={"WWW-Authenticate": "Bearer"})
    try:
        payload = jwt.decode(creds.credentials, get_settings().jwt_secret, algorithms=["HS256"], options={"require": ["exp", "sub"]})
        return User(username=payload["sub"], role=payload["role"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid or expired token", headers={"WWW-Authenticate": "Bearer"}) from None


def require_coordinator(user: User = Depends(current_user)) -> User:
    """Valid token, wrong role -> 403 and nothing is performed."""
    if user.role != "COORDINATOR":
        raise HTTPException(status_code=403, detail="Your role is not allowed to do this.")
    return user


def upsert_user(conn: sqlite3.Connection, username: str, password: str, role: Role) -> None:
    conn.execute(
        "INSERT INTO user_account (username, password_hash, role) VALUES (?,?,?) "
        "ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role",
        (username, hash_password(password), role),
    )
