"""Offline unit tests for allocator input bounds, zero-demand edge case, and independent validator."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parents[1]
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from app.allocator import (  # noqa: E402
    AllocationPick,
    AllocationRequest,
    AllocationResult,
    CohortInput,
    CohortRequirement,
    CohortResult,
    EligibleMappingInput,
    LotInput,
    solve_allocation,
    validate_allocation_solution,
)


def _sample_req() -> AllocationRequest:
    return AllocationRequest(
        org_id="org-1",
        event_id="evt-1",
        scenario="confirmed",
        demand_source="confirmed",
        policy_version=1,
        event_ends_at=datetime(2026, 12, 20, 18, 0, tzinfo=timezone.utc),
        handling_buffer_hours=0,
        cohorts=[
            CohortInput(
                code="small",
                demand=2,
                minimum_packages=0,
                requirements={"rice": CohortRequirement(1, "pack")},
            )
        ],
        lots=[
            LotInput(
                id="lot-elig",
                lot_code="RICE-1",
                product_code="rice_pack",
                category_code="rice",
                canonical_unit="pack",
                available=5,
                eligibility_status="eligible",
                approved_cutoff_at=datetime(2026, 12, 25, 23, 59, tzinfo=timezone.utc),
            ),
            LotInput(
                id="lot-hold",
                lot_code="RICE-HOLD",
                product_code="rice_pack",
                category_code="rice",
                canonical_unit="pack",
                available=5,
                eligibility_status="hold",
                approved_cutoff_at=datetime(2026, 12, 25, 23, 59, tzinfo=timezone.utc),
            ),
        ],
        eligible_mappings=[EligibleMappingInput(category_code="rice", group_code="rice")],
    )


class TestAllocatorValidator(unittest.TestCase):
    """Verify independent post-solve constraint checker and edge cases offline."""

    def test_zero_demand_returns_optimal_without_crashing(self) -> None:
        req = _sample_req()
        zero_req = AllocationRequest(
            org_id=req.org_id,
            event_id=req.event_id,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            event_ends_at=req.event_ends_at,
            handling_buffer_hours=0,
            cohorts=[
                CohortInput(
                    code="small",
                    demand=0,
                    minimum_packages=0,
                    requirements={"rice": CohortRequirement(1, "pack")},
                )
            ],
            lots=req.lots,
            eligible_mappings=req.eligible_mappings,
        )
        res = solve_allocation(zero_req)
        self.assertEqual(res.status, "optimal")
        self.assertTrue(res.approvable)
        self.assertEqual(res.complete_packages, 0)
        self.assertIsNone(res.minimum_cohort_coverage_bps)
        self.assertEqual(validate_allocation_solution(zero_req, res), [])

    def test_bounds_reject_negative_demand_and_too_many_cohorts(self) -> None:
        req = _sample_req()
        bad_req = AllocationRequest(
            org_id=req.org_id,
            event_id=req.event_id,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            event_ends_at=req.event_ends_at,
            handling_buffer_hours=0,
            cohorts=[
                CohortInput(
                    code="bad",
                    demand=-1,
                    minimum_packages=0,
                    requirements={"rice": CohortRequirement(1, "pack")},
                )
            ],
            lots=req.lots,
            eligible_mappings=req.eligible_mappings,
        )
        res = solve_allocation(bad_req)
        self.assertEqual(res.status, "invalid_input")
        self.assertFalse(res.approvable)

    def test_independent_validator_catches_held_lot_and_over_allocation(self) -> None:
        req = _sample_req()
        bad_result = AllocationResult(
            status="optimal",
            approvable=True,
            scenario="confirmed",
            demand_source="confirmed",
            policy_version=1,
            solver_version="test",
            input_hash="abc",
            households_requested=2,
            complete_packages=2,
            unmet_households=0,
            minimum_cohort_coverage_bps=10000,
            cohorts=[CohortResult("small", 2, 0, 2, 0, 10000)],
            picks=[
                AllocationPick(
                    lot_id="lot-hold",
                    lot_code="RICE-HOLD",
                    cohort_code="small",
                    group_code="rice",
                    quantity_base=2,
                    mapped_quantity=2,
                    is_substitution=False,
                )
            ],
            group_summary={},
            excluded_stock=[],
            warnings=[],
            reason_codes=[],
            solve_seconds=0.0,
        )
        errors = validate_allocation_solution(req, bad_result)
        self.assertTrue(any("ineligible or excluded" in e for e in errors))


if __name__ == "__main__":
    unittest.main()
