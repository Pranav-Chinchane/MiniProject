"""E3 HTTP wrapper. Stateless. Internal, port 8003."""

from __future__ import annotations

from fastapi import Depends, FastAPI, HTTPException

from ..common.models import RationRequest, RationResponse
from ..common.service_auth import require_service_key
from .rationing import ration

app = FastAPI(title="E3 Rationing Engine", dependencies=[Depends(require_service_key)])


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "engine": "E3"}


@app.post("/ration", response_model=RationResponse)
def ration_endpoint(req: RationRequest) -> RationResponse:
    flight_ids = {f.flight_id for f in req.scenario.flights}
    if {e.flight_id for e in req.baseline} != flight_ids or any(e.runway_id is None for e in req.baseline):
        raise HTTPException(status_code=422, detail="Baseline schedule is missing or incomplete; RBS needs a full baseline.")
    if req.event.runway_id not in {r.runway_id for r in req.scenario.runways}:
        raise HTTPException(status_code=422, detail="The event's runway is not in this scenario.")
    return ration(req)
