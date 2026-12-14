"""Static contract tests for Migration 0006 (T13 reporting & audit)."""

from __future__ import annotations

import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATION_0006 = (
    REPO_ROOT
    / "supabase"
    / "migrations"
    / "202612140006_reporting_views_and_audit.sql"
)


class TestMigration0006Contract(unittest.TestCase):
    """Verify Migration 0006 enforces unit separation, security_invoker, and admin-only audit."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.sql = MIGRATION_0006.read_text(encoding="utf-8").lower()

    def test_views_use_security_invoker_and_unit_grouping(self) -> None:
        self.assertIn("with (security_invoker = true)", self.sql)
        self.assertIn("group by la.org_id, u.canonical_unit, u.dimension", self.sql)

    def test_audit_rpc_enforces_admin_and_fixed_search_path(self) -> None:
        self.assertIn("set search_path = pg_catalog, public", self.sql)
        self.assertIn("v_role is distinct from 'admin'::public.app_role", self.sql)


if __name__ == "__main__":
    unittest.main()
