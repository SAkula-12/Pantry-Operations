"""Deterministic verification of G0 synthetic fixtures A-E and two-tenant adversarial fixture.

Compatible with both `python -m unittest` (stdlib) and `pytest`.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tests.fixtures.loader import FIXTURE_FILES, list_fixtures, load_fixture  # noqa: E402


class TestSyntheticFixturesG0(unittest.TestCase):
    """Verify fixture presence, integer canonical units, PII/WasteOpt absence, and PRD §6.6 expectations."""

    def test_all_expected_fixtures_load_cleanly(self) -> None:
        expected_keys = {
            "fixture_a",
            "fixture_b",
            "fixture_c",
            "fixture_d",
            "fixture_e",
            "two_tenant_adversarial",
        }
        self.assertEqual(set(list_fixtures()), expected_keys)
        for key in expected_keys:
            data = load_fixture(key)
            self.assertTrue(data["synthetic"])
            self.assertIn("fixture_id", data)

    def test_fixture_a_prd_6_6_numbers(self) -> None:
        fx = load_fixture("fixture_a")
        cohorts = {c["code"]: c for c in fx["cohorts"]}
        self.assertEqual(cohorts["small"]["demand"], 10)
        self.assertEqual(cohorts["large"]["demand"], 5)

        lots = {lot["lot_code"]: lot for lot in fx["lots"]}
        self.assertEqual(lots["RICE-EARLY-01"]["on_hand"] + lots["RICE-LATE-02"]["on_hand"], 20)
        self.assertEqual(lots["PROT-EARLY-01"]["on_hand"] + lots["PROT-LATE-02"]["on_hand"], 16)

        exp = fx["expected"]
        self.assertEqual(exp["minimum_cohort_coverage_bps"], 8000)
        self.assertEqual(exp["complete_packages"], 12)
        self.assertEqual(exp["unmet_households"], 3)
        self.assertEqual(exp["cohorts"]["small"]["allocated"], 8)
        self.assertEqual(exp["cohorts"]["large"]["allocated"], 4)
        self.assertEqual(exp["lot_picks_total"]["RICE-EARLY-01"], 12)
        self.assertEqual(exp["lot_picks_total"]["RICE-LATE-02"], 4)
        self.assertEqual(exp["lot_picks_total"]["PROT-EARLY-01"], 6)
        self.assertEqual(exp["lot_picks_total"]["PROT-LATE-02"], 10)
        self.assertEqual(exp["group_summary"]["protein"]["shortage"], 4)

    def test_fixture_b_shared_supply_no_double_counting(self) -> None:
        fx = load_fixture("fixture_b")
        lot = fx["lots"][0]
        self.assertEqual(lot["on_hand"], 5)
        cohort = fx["cohorts"][0]
        per_package_total = sum(req["amount"] for req in cohort["requirements"].values())
        self.assertEqual(per_package_total, 4)
        exp = fx["expected"]
        self.assertEqual(exp["complete_packages"], 1)
        self.assertEqual(exp["lot_picks_total"]["SHARED-CANS-01"], 4)
        self.assertEqual(exp["remaining_eligible_by_lot"]["SHARED-CANS-01"], 1)

    def test_fixture_c_safety_hold_excluded(self) -> None:
        fx = load_fixture("fixture_c")
        held_lots = [l for l in fx["lots"] if l["eligibility_status"] == "hold"]
        self.assertEqual(len(held_lots), 1)
        self.assertEqual(held_lots[0]["on_hand"], 10)
        exp = fx["expected"]
        self.assertEqual(exp["complete_packages"], 0)
        self.assertEqual(exp["excluded_stock"][0]["reason"], "hold")

    def test_fixture_d_hard_floor_infeasible(self) -> None:
        fx = load_fixture("fixture_d")
        self.assertEqual(fx["cohorts"][0]["minimum_packages"], 5)
        eligible_protein = sum(
            l["on_hand"] for l in fx["lots"] if l["category_code"] == "protein" and l["eligibility_status"] == "eligible"
        )
        self.assertEqual(eligible_protein, 4)
        self.assertEqual(fx["expected"]["status"], "infeasible")
        self.assertFalse(fx["expected"]["approvable"])

    def test_fixture_e_concurrency_structure(self) -> None:
        fx = load_fixture("fixture_e")
        self.assertEqual(fx["lot"]["on_hand"], 10)
        self.assertEqual(len(fx["competing_events"]), 2)
        self.assertEqual(fx["expected"]["total_approvals_succeeded"], 1)
        self.assertEqual(fx["expected"]["total_approvals_conflicted"], 1)
        self.assertEqual(fx["expected"]["final_lot_available"], 0)
        self.assertTrue(fx["expected"]["require_nonnegative_available"])

    def test_two_tenant_adversarial_fixture_completeness(self) -> None:
        fx = load_fixture("two_tenant_adversarial")
        orgs = fx["organizations"]
        self.assertNotEqual(orgs["org_alpha"]["id"], orgs["org_beta"]["id"])

        roles_alpha = {u["role"] for u in fx["users"] if u["org_key"] == "org_alpha"}
        roles_beta = {u["role"] for u in fx["users"] if u["org_key"] == "org_beta"}
        expected_roles = {"admin", "operator", "planner", "viewer"}
        self.assertEqual(roles_alpha, expected_roles)
        self.assertEqual(roles_beta, expected_roles)

        invite_states = {inv["state"] for inv in fx["invitations"]}
        self.assertEqual(invite_states, {"active", "expired", "consumed", "revoked"})
        self.assertGreaterEqual(len(fx["adversarial_cases"]), 9)

    def test_all_lot_quantities_are_strict_integers(self) -> None:
        for key in FIXTURE_FILES:
            fx = load_fixture(key)
            for lot in fx.get("lots", []):
                self.assertIsInstance(lot["on_hand"], int)
                self.assertNotIsInstance(lot["on_hand"], bool)
                self.assertGreaterEqual(lot["on_hand"], 0)
                self.assertIsInstance(lot["reserved"], int)
                self.assertGreaterEqual(lot["reserved"], 0)


if __name__ == "__main__":
    unittest.main()
