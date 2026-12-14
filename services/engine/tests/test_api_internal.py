"""FastAPI /internal/forecast and /internal/allocate endpoint tests."""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ENGINE_ROOT.parents[1]
for p in (str(ENGINE_ROOT), str(REPO_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    from fastapi.testclient import TestClient
    from app.allocator import HAS_ORTOOLS
    from app.main import app

    HAS_FASTAPI = True
except ImportError:  # pragma: no cover - verified in CI
    HAS_FASTAPI = False
    HAS_ORTOOLS = False
    TestClient = None  # type: ignore[assignment]
    app = None  # type: ignore[assignment]

from tests.fixtures.loader import load_fixture  # noqa: E402


@unittest.skipUnless(HAS_FASTAPI and HAS_ORTOOLS, "fastapi/ortools not installed locally")
class TestInternalEngineAPI(unittest.TestCase):
    """Verify stateless internal compute endpoints and shared-secret guard."""

    def setUp(self) -> None:
        self.client = TestClient(app)
        os.environ.pop("ENGINE_SHARED_SECRET", None)

    def test_health(self) -> None:
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")

    def test_internal_forecast_endpoint(self) -> None:
        payload = {
            "event_id": "evt-api-1",
            "event_type": "sunday_delivery",
            "cohort_code": "small",
            "target_event_date": "2026-12-20",
            "history": [
                {
                    "event_date": f"2026-10-{1 + i * 5:02d}",
                    "event_type": "sunday_delivery",
                    "cohort_code": "small",
                    "observation_status": "complete_arrivals",
                    "households_arrived": val,
                }
                for i, val in enumerate([80, 85, 90, 95, 100, 105])
            ],
        }
        resp = self.client.post("/internal/forecast", json=payload)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["advisory_expected_count"], 93)
        self.assertEqual(body["effective_demand"], 93)

    def test_internal_allocate_fixture_a_and_secret_guard(self) -> None:
        fx = load_fixture("fixture_a")
        payload = {
            "org_id": fx["org"]["id"],
            "event_id": fx["event"]["id"],
            "scenario": "confirmed",
            "demand_source": fx["event"]["demand_source"],
            "policy_version": fx["policy_version"]["version"],
            "event_ends_at": fx["event"]["ends_at"],
            "handling_buffer_hours": fx["policy_version"]["handling_buffer_hours"],
            "cohorts": fx["cohorts"],
            "lots": [
                {
                    "id": l["id"],
                    "lot_code": l["lot_code"],
                    "product_code": l["product_code"],
                    "category_code": l["category_code"],
                    "canonical_unit": l["canonical_unit"],
                    "available": l["on_hand"] - l["reserved"],
                    "eligibility_status": l["eligibility_status"],
                    "approved_cutoff_at": l["approved_cutoff_at"],
                    "revision": l["revision"],
                }
                for l in fx["lots"]
            ],
            "eligible_mappings": fx["eligible_mappings"],
        }
        resp = self.client.post("/internal/allocate", json=payload)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["status"], "optimal")
        self.assertEqual(body["complete_packages"], 12)
        self.assertEqual(body["minimum_cohort_coverage_bps"], 8000)

        os.environ["ENGINE_SHARED_SECRET"] = "test-secret"
        try:
            unauth = self.client.post("/internal/allocate", json=payload)
            self.assertEqual(unauth.status_code, 401)
            auth = self.client.post(
                "/internal/allocate",
                json=payload,
                headers={"X-Engine-Secret": "test-secret"},
            )
            self.assertEqual(auth.status_code, 200)
        finally:
            os.environ.pop("ENGINE_SHARED_SECRET", None)


if __name__ == "__main__":
    unittest.main()
