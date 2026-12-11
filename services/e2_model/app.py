"""E2 HTTP wrapper. Stateless: everything arrives in the request. Internal, port 8002."""

from __future__ import annotations

from fastapi import Depends, FastAPI

from ..common.models import SolveRequest, SolveResponse
from ..common.service_auth import require_service_key
from .model import solve

app = FastAPI(title="E2 Integer-Programming Engine", dependencies=[Depends(require_service_key)])


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "engine": "E2"}


@app.post("/solve", response_model=SolveResponse)
def solve_endpoint(req: SolveRequest) -> SolveResponse:
    return solve(req)
