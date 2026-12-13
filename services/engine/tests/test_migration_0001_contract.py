"""Static security & schema contract tests for Migration 0001 (offline verification).

Note: These checks verify DDL invariants, RLS enablement, composite FKs,
append-only audit guards, and SECURITY DEFINER RPC hardening. They complement
(and do NOT replace) live PostgreSQL execution of tests/db/test_t01_rls.sql.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
MIGRATION_0001 = REPO_ROOT / "supabase" / "migrations" / "202612130001_tenancy_rbac_audit.sql"


class TestMigration0001Contract(unittest.TestCase):
    """Verify Migration 0001 meets G1 security and tenancy guardrails."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.sql = MIGRATION_0001.read_text(encoding="utf-8")
        cls.lower_sql = cls.sql.lower()

    def test_no_recipient_or_wasteopt_tables(self) -> None:
        for forbidden in ("wasteopt", "create table public.recipients", "create table public.clients"):
            self.assertNotIn(forbidden, self.lower_sql)

    def test_rls_and_force_rls_on_all_tables(self) -> None:
        for table in ("organizations", "memberships", "invitations", "audit_events"):
            self.assertIn(f"alter table public.{table} enable row level security;", self.lower_sql)
            self.assertIn(f"alter table public.{table} force row level security;", self.lower_sql)

    def test_audit_events_strictly_append_only(self) -> None:
        self.assertIn("revoke all on public.audit_events from public, anon, authenticated;", self.lower_sql)
        self.assertIn("before update or delete on public.audit_events", self.lower_sql)
        self.assertIn("prevent_audit_mutation()", self.lower_sql)

    def test_composite_tenant_keys_and_fks_present(self) -> None:
        for constraint in (
            "unique (org_id, id)",
            "unique (org_id, user_id)",
            "foreign key (org_id, created_by) references public.memberships(org_id, user_id)",
        ):
            self.assertIn(constraint, self.lower_sql)

    def test_all_security_definer_functions_set_search_path(self) -> None:
        blocks = re.split(r"create\s+or\s+replace\s+function\s+", self.lower_sql)[1:]
        self.assertGreaterEqual(len(blocks), 6)
        for block in blocks:
            if "security definer" in block:
                self.assertIn("set search_path = pg_catalog, public", block)

    def test_accept_invitation_hashes_token_and_checks_lifecycle(self) -> None:
        match = re.search(
            r"create or replace function public\.accept_invitation\(.*?\$\$;\s*",
            self.lower_sql,
            flags=re.DOTALL,
        )
        self.assertIsNotNone(match)
        fn = match.group(0)
        self.assertIn("auth.uid()", fn)
        self.assertIn("pg_catalog.sha256", fn)
        self.assertIn("for update", fn)
        self.assertIn("revoked_at is not null", fn)
        self.assertIn("consumed_at is not null", fn)
        self.assertIn("expires_at <= now()", fn)
        self.assertIn("v_inv.org_id <> p_expected_org_id", fn)


if __name__ == "__main__":
    unittest.main()
