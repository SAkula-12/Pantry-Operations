"""Minimal FastAPI entrypoint for PantryOpt compute engine (G0 baseline).

Forecasting and allocation solver endpoints are intentionally deferred to Gate G2.
"""

from fastapi import FastAPI

app = FastAPI(
    title="PantryOpt Engine",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
)


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness check for internal compute orchestration."""
    return {"status": "ok", "service": "pantryopt-engine", "gate": "G0"}
