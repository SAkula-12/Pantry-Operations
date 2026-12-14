"""FastAPI entrypoint for PantryOpt internal compute service (Gate G2).

Stateless compute service accepting validated, minimized JSON snapshots.
Does NOT hold Supabase service-role keys or mutate inventory directly.
"""

from __future__ import annotations

import os
from datetime import date, datetime
from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.allocator import (
    AllocationRequest,
    CohortInput,
    CohortRequirement,
    EligibleMappingInput,
    LotInput,
    allocation_result_to_dict,
    solve_allocation,
)
from app.forecasting import (
    HistoricalDemandRecord,
    ObservationStatus,
    forecast_result_to_dict,
    generate_demand_forecast,
)

app = FastAPI(
    title="PantryOpt Engine",
    version="0.2.0",
    docs_url=None,
    redoc_url=None,
)


def verify_internal_secret(x_engine_secret: str | None = Header(default=None)) -> None:
    """Enforce shared secret when ENGINE_SHARED_SECRET is configured."""
    expected = os.getenv("ENGINE_SHARED_SECRET")
    if expected and x_engine_secret != expected:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal engine secret",
        )


class HistoricalDemandItem(BaseModel):
    event_date: date
    event_type: str = Field(min_length=1, max_length=80)
    cohort_code: str = Field(min_length=1, max_length=64)
    observation_status: ObservationStatus
    households_confirmed: int | None = Field(default=None, ge=0)
    households_arrived: int | None = Field(default=None, ge=0)
    households_served: int | None = Field(default=None, ge=0)
    households_unserved_known: int | None = Field(default=None, ge=0)


class ForecastRequestPayload(BaseModel):
    event_id: str = Field(min_length=1)
    event_type: str = Field(min_length=1, max_length=80)
    cohort_code: str = Field(min_length=1, max_length=64)
    target_event_date: date
    history: list[HistoricalDemandItem] = Field(default_factory=list)
    confirmed_count: int | None = Field(default=None, ge=0)
    manual_estimate: int | None = Field(default=None, ge=0)
    as_of: datetime | None = None
    seasonal_lag: int | None = Field(default=None, ge=1)


class CohortRequirementPayload(BaseModel):
    amount: int = Field(ge=0)
    canonical_unit: str = Field(min_length=1, max_length=32)


class CohortPayload(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    demand: int = Field(ge=0)
    minimum_packages: int = Field(default=0, ge=0)
    requirements: dict[str, CohortRequirementPayload]


class LotPayload(BaseModel):
    id: str = Field(min_length=1)
    lot_code: str = Field(min_length=1, max_length=80)
    product_code: str = Field(min_length=1, max_length=64)
    category_code: str = Field(min_length=1, max_length=64)
    canonical_unit: str = Field(min_length=1, max_length=32)
    available: int = Field(ge=0)
    eligibility_status: Literal["pending_review", "eligible", "hold", "recalled", "rejected"]
    approved_cutoff_at: datetime | None = None
    revision: int = Field(default=1, ge=1)


class EligibleMappingPayload(BaseModel):
    category_code: str = Field(min_length=1, max_length=64)
    group_code: str = Field(min_length=1, max_length=64)
    factor_num: int = Field(default=1, gt=0)
    factor_den: int = Field(default=1, gt=0)
    is_substitution: bool = False
    product_code: str | None = None


class AllocateRequestPayload(BaseModel):
    org_id: str = Field(min_length=1)
    event_id: str = Field(min_length=1)
    scenario: str = Field(default="confirmed", min_length=1, max_length=64)
    demand_source: str = Field(default="confirmed", min_length=1, max_length=64)
    policy_version: int = Field(ge=1)
    event_ends_at: datetime
    handling_buffer_hours: int = Field(default=0, ge=0)
    cohorts: list[CohortPayload]
    lots: list[LotPayload]
    eligible_mappings: list[EligibleMappingPayload]
    time_budget_seconds: float = Field(default=30.0, gt=0, le=30.0)
    random_seed: int = 42


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness check for internal compute orchestration."""
    return {"status": "ok", "service": "pantryopt-engine", "gate": "G2"}


@app.post("/internal/forecast", dependencies=[Depends(verify_internal_secret)])
def internal_forecast(payload: ForecastRequestPayload) -> dict[str, object]:
    """Generate an advisory demand forecast with confirmed-demand override."""
    history = [
        HistoricalDemandRecord(
            event_date=item.event_date,
            event_type=item.event_type,
            cohort_code=item.cohort_code,
            observation_status=item.observation_status,
            households_confirmed=item.households_confirmed,
            households_arrived=item.households_arrived,
            households_served=item.households_served,
            households_unserved_known=item.households_unserved_known,
        )
        for item in payload.history
    ]
    result = generate_demand_forecast(
        event_id=payload.event_id,
        event_type=payload.event_type,
        cohort_code=payload.cohort_code,
        target_event_date=payload.target_event_date,
        history=history,
        confirmed_count=payload.confirmed_count,
        manual_estimate=payload.manual_estimate,
        as_of=payload.as_of,
        seasonal_lag=payload.seasonal_lag,
    )
    return forecast_result_to_dict(result)


@app.post("/internal/allocate", dependencies=[Depends(verify_internal_secret)])
def internal_allocate(payload: AllocateRequestPayload) -> dict[str, object]:
    """Solve single-event package allocation from a validated snapshot."""
    req = AllocationRequest(
        org_id=payload.org_id,
        event_id=payload.event_id,
        scenario=payload.scenario,
        demand_source=payload.demand_source,
        policy_version=payload.policy_version,
        event_ends_at=payload.event_ends_at,
        handling_buffer_hours=payload.handling_buffer_hours,
        cohorts=[
            CohortInput(
                code=c.code,
                demand=c.demand,
                minimum_packages=c.minimum_packages,
                requirements={
                    g: CohortRequirement(amount=r.amount, canonical_unit=r.canonical_unit)
                    for g, r in c.requirements.items()
                },
            )
            for c in payload.cohorts
        ],
        lots=[
            LotInput(
                id=l.id,
                lot_code=l.lot_code,
                product_code=l.product_code,
                category_code=l.category_code,
                canonical_unit=l.canonical_unit,
                available=l.available,
                eligibility_status=l.eligibility_status,
                approved_cutoff_at=l.approved_cutoff_at,
                revision=l.revision,
            )
            for l in payload.lots
        ],
        eligible_mappings=[
            EligibleMappingInput(
                category_code=m.category_code,
                group_code=m.group_code,
                factor_num=m.factor_num,
                factor_den=m.factor_den,
                is_substitution=m.is_substitution,
                product_code=m.product_code,
            )
            for m in payload.eligible_mappings
        ],
        time_budget_seconds=payload.time_budget_seconds,
        random_seed=payload.random_seed,
    )
    result = solve_allocation(req)
    return allocation_result_to_dict(result)
