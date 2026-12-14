"""Static security & schema contract tests for Migrations 0002-0004 (G1)."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATIONS_DIR = REPO_ROOT / "supabase" / "migrations"


class TestMigrationsG1Contract(unittest.TestCase):
    """Verify Migrations 0002-0004 adhere to RLS, composite FK, and ledger invariants."""

    def _read(self, filename: str) -> str:
        return (MIGRATIONS_DIR / filename).read_text(encoding="utf-8").lower()

    def test_migration_0002_rls_and_composite_fks(self) -> None:
        sql = self._read("202612130002_reference_policies.sql")
        for table in (
            "policy_versions",
            "units",
            "categories",
            "products",
            "package_templates",
            "package_requirements",
            "eligible_mappings",
        ):
            self.assertIn(f"alter table public.{table} enable row level security;", sql)
            self.assertIn(f"alter table public.{table} force row level security;", sql)
            self.assertIn(f"uq_{table}_org_id_id unique (org_id, id)", sql)

    def test_migration_0003_append_only_movements_and_admin_hold_release(self) -> None:
        sql = self._read("202612130003_inventory_ledger_holds.sql")
        self.assertIn("before update or delete on public.inventory_movements", sql)
        self.assertIn("prevent_movement_mutation()", sql)
        self.assertIn("v_role <> 'admin'::public.app_role", sql)
        self.assertIn("recalled or rejected stock cannot be restored to eligible", sql)
        self.assertNotIn("references public.distribution_events", sql)
        self.assertNotIn("references public.allocation_runs", sql)

    def test_migration_0004_no_pii_and_atomic_import_keys(self) -> None:
        sql = self._read("202612130004_csv_imports.sql")
        non_comment_sql = "\n".join(
            line for line in sql.splitlines() if not line.lstrip().startswith("--")
        )
        for pii_term in ("recipient", "client_name", "address", "phone", "ssn"):
            self.assertNotIn(pii_term, non_comment_sql)
        self.assertIn("unique (org_id, source, external_id)", sql)
        self.assertIn("import conflict on external_id", sql)

    def test_all_security_definer_functions_in_0002_0004_set_search_path(self) -> None:
        for fname in (
            "202612130002_reference_policies.sql",
            "202612130003_inventory_ledger_holds.sql",
            "202612130004_csv_imports.sql",
        ):
            sql = self._read(fname)
            blocks = re.split(r"create\s+or\s+replace\s+function\s+", sql)[1:]
            self.assertGreaterEqual(len(blocks), 1)
            for block in blocks:
                if "security definer" in block:
                    self.assertIn("set search_path = pg_catalog, public", block)


if __name__ == "__main__":
    unittest.main()
