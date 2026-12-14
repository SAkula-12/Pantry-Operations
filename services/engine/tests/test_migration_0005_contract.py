"""Static security & schema contract tests for Migration 0005 (G2/G3)."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATION_0005 = (
    REPO_ROOT
    / "supabase"
    / "migrations"
    / "202612140005_events_allocations_reconciliations.sql"
)


class TestMigration0005Contract(unittest.TestCase):
    """Verify Migration 0005 enforces RLS, composite FKs, lock order, and safety invalidation."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.sql = MIGRATION_0005.read_text(encoding="utf-8").lower()

    def test_rls_and_composite_fks_on_all_tables(self) -> None:
        for table in (
            "distribution_events",
            "event_cohorts",
            "forecast_runs",
            "allocation_runs",
            "allocation_lines",
            "reservations",
            "reconciliations",
            "reconciliation_lines",
        ):
            self.assertIn(f"alter table public.{table} enable row level security;", self.sql)
            self.assertIn(f"alter table public.{table} force row level security;", self.sql)
            self.assertIn(f"uq_{table}_org_id_id unique (org_id, id)", self.sql)

    def test_reservations_unique_and_deterministic_lock_order(self) -> None:
        self.assertIn("unique (run_id, lot_id)", self.sql)
        self.assertIn("order by al.lot_id asc", self.sql)
        self.assertIn("order by r.lot_id asc", self.sql)

    def test_safety_invalidation_hook_and_search_path(self) -> None:
        self.assertIn("plan.invalidated_by_safety_hold", self.sql)
        blocks = re.split(r"create\s+or\s+replace\s+function\s+", self.sql)[1:]
        self.assertGreaterEqual(len(blocks), 8)
        for block in blocks:
            if "security definer" in block:
                self.assertIn("set search_path = pg_catalog, public", block)


if __name__ == "__main__":
    unittest.main()
