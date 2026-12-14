"""OR-Tools CP-SAT solver tests: Fixtures A-D, FEFO, randomized invariants & exhaustive check."""

from __future__ import annotations

import random
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ENGINE_ROOT.parents[1]
for p in (str(ENGINE_ROOT), str(REPO_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.allocator import (  # noqa: E402
    HAS_ORTOOLS,
    AllocationRequest,
    CohortInput,
    CohortRequirement,
    EligibleMappingInput,
    LotInput,
    solve_allocation,
    validate_allocation_solution,
)
from tests.fixtures.loader import load_fixture  # noqa: E402


def _req_from_fixture(fx: dict) -> AllocationRequest:
    cohorts = [
        CohortInput(
            code=c["code"],
            demand=c["demand"],
            minimum_packages=c["minimum_packages"],
            requirements={
                g: CohortRequirement(amount=r["amount"], canonical_unit=r["canonical_unit"])
                for g, r in c["requirements"].items()
            },
        )
        for c in fx["cohorts"]
    ]
    lots = [
        LotInput(
            id=l["id"],
            lot_code=l["lot_code"],
            product_code=l["product_code"],
            category_code=l["category_code"],
            canonical_unit=l["canonical_unit"],
            available=l["on_hand"] - l["reserved"],
            eligibility_status=l["eligibility_status"],
            approved_cutoff_at=(
                datetime.fromisoformat(l["approved_cutoff_at"].replace("Z", "+00:00"))
                if l.get("approved_cutoff_at")
                else None
            ),
            revision=l.get("revision", 1),
        )
        for l in fx["lots"]
    ]
    mappings = [
        EligibleMappingInput(
            category_code=m["category_code"],
            group_code=m["group_code"],
            factor_num=m["factor_num"],
            factor_den=m["factor_den"],
            is_substitution=m["is_substitution"],
        )
        for m in fx["eligible_mappings"]
    ]
    return AllocationRequest(
        org_id=fx["org"]["id"],
        event_id=fx["event"]["id"],
        scenario="confirmed",
        demand_source=fx["event"]["demand_source"],
        policy_version=fx["policy_version"]["version"],
        event_ends_at=datetime.fromisoformat(fx["event"]["ends_at"].replace("Z", "+00:00")),
        handling_buffer_hours=fx["policy_version"]["handling_buffer_hours"],
        cohorts=cohorts,
        lots=lots,
        eligible_mappings=mappings,
    )


def _exhaustive_best_tiny(demand_a: int, demand_b: int, req_a: int, req_b: int, supply: int) -> tuple[int, int]:
    """Exhaustive enumeration reference for 2-cohort single-resource tiny instances."""
    best_obj = (-1, -1)
    for xa in range(demand_a + 1):
        for xb in range(demand_b + 1):
            if xa * req_a + xb * req_b > supply:
                continue
            covs = []
            if demand_a > 0:
                covs.append((10000 * xa) // demand_a)
            if demand_b > 0:
                covs.append((10000 * xb) // demand_b)
            z = min(covs) if covs else 0
            obj = (z, xa + xb)
            if obj > best_obj:
                best_obj = obj
    return best_obj


@unittest.skipUnless(HAS_ORTOOLS, "ortools not installed in local offline environment")
class TestAllocatorCPSAT(unittest.TestCase):
    """Verify PRD §6.6 Fixtures A-D, FEFO, randomized invariants & exhaustive check."""

    def test_fixture_a_no_substitutions_and_fefo_split(self) -> None:
        fx = load_fixture("fixture_a")
        req = _req_from_fixture(fx)
        res = solve_allocation(req)

        self.assertEqual(res.status, "optimal")
        self.assertTrue(res.approvable)
        self.assertEqual(res.minimum_cohort_coverage_bps, 8000)
        self.assertEqual(res.complete_packages, 12)
        self.assertEqual(res.unmet_households, 3)

        by_cohort = {c.code: c.allocated for c in res.cohorts}
        self.assertEqual(by_cohort, {"small": 8, "large": 4})

        by_lot: dict[str, int] = {}
        for p in res.picks:
            by_lot[p.lot_code] = by_lot.get(p.lot_code, 0) + p.quantity_base
        self.assertEqual(by_lot["RICE-EARLY-01"], 12)
        self.assertEqual(by_lot["RICE-LATE-02"], 4)
        self.assertEqual(by_lot["PROT-EARLY-01"], 6)
        self.assertEqual(by_lot["PROT-LATE-02"], 10)
        self.assertEqual(res.group_summary["protein"].shortage, 4)
        self.assertIn("PROTEIN_SHORTAGE", res.warnings)
        self.assertEqual(validate_allocation_solution(req, res), [])

    def test_fixture_b_shared_supply_no_double_counting(self) -> None:
        fx = load_fixture("fixture_b")
        req = _req_from_fixture(fx)
        res = solve_allocation(req)

        self.assertEqual(res.status, "optimal")
        self.assertEqual(res.complete_packages, 1)
        self.assertEqual(res.unmet_households, 1)
        self.assertEqual(res.minimum_cohort_coverage_bps, 5000)
        total_cans = sum(p.quantity_base for p in res.picks)
        self.assertEqual(total_cans, 4)
        self.assertEqual(validate_allocation_solution(req, res), [])

    def test_fixture_c_safety_hold_excluded(self) -> None:
        fx = load_fixture("fixture_c")
        req = _req_from_fixture(fx)
        res = solve_allocation(req)

        self.assertEqual(res.status, "optimal")
        self.assertEqual(res.complete_packages, 0)
        self.assertEqual(res.picks, [])
        self.assertEqual(len(res.excluded_stock), 1)
        self.assertEqual(res.excluded_stock[0].reason, "hold")
        self.assertIn("EXCLUDED_HELD_STOCK", res.warnings)
        self.assertEqual(validate_allocation_solution(req, res), [])

    def test_fixture_d_hard_floor_infeasible(self) -> None:
        fx = load_fixture("fixture_d")
        req = _req_from_fixture(fx)
        res = solve_allocation(req)

        self.assertEqual(res.status, "infeasible")
        self.assertFalse(res.approvable)
        self.assertIn("HARD_MINIMUM_FLOOR_UNMET", res.reason_codes)
        self.assertEqual(validate_allocation_solution(req, res), [])

    def test_randomized_property_invariants_and_exhaustive_reference(self) -> None:
        rng = random.Random(20261213)
        for idx in range(25):
            d_a = rng.randint(1, 8)
            d_b = rng.randint(1, 8)
            r_a = rng.randint(1, 3)
            r_b = rng.randint(1, 3)
            supply = rng.randint(0, (d_a * r_a + d_b * r_b) + 2)
            req = AllocationRequest(
                org_id="org-rand",
                event_id=f"evt-rand-{idx}",
                scenario="confirmed",
                demand_source="confirmed",
                policy_version=1,
                event_ends_at=datetime(2026, 12, 20, 18, 0, tzinfo=timezone.utc),
                handling_buffer_hours=0,
                cohorts=[
                    CohortInput("a", d_a, 0, {"g1": CohortRequirement(r_a, "pack")}),
                    CohortInput("b", d_b, 0, {"g1": CohortRequirement(r_b, "pack")}),
                ],
                lots=[
                    LotInput(
                        id="lot-1",
                        lot_code="L1",
                        product_code="p1",
                        category_code="c1",
                        canonical_unit="pack",
                        available=supply,
                        eligibility_status="eligible",
                        approved_cutoff_at=datetime(2026, 12, 25, 0, 0, tzinfo=timezone.utc),
                    )
                ],
                eligible_mappings=[EligibleMappingInput("c1", "g1")],
            )
            res = solve_allocation(req)
            self.assertEqual(res.status, "optimal")
            self.assertEqual(validate_allocation_solution(req, res), [])

            best_z, best_sum = _exhaustive_best_tiny(d_a, d_b, r_a, r_b, supply)
            self.assertEqual(res.minimum_cohort_coverage_bps, best_z)
            self.assertEqual(res.complete_packages, best_sum)


if __name__ == "__main__":
    unittest.main()
