# PantryOpt — Release Evidence Log

**Baseline:** [docs/PRD.md](./PRD.md) (v1.0)  
**Rule:** A developer or agent must **never** claim a ticket, acceptance test (`T01`–`T14`), or release gate (`G0`–`G5`) is complete without exact runnable command, environment, output, and pass/fail evidence recorded below.

---

## 1. Release Gate Status Summary

| Gate | Description | Status | Verified Date | Commit / Ref | Notes |
|---|---|---|---|---|---|
| `G0` | Development baseline (monorepo, PRD, traceability, ADRs, deterministic synthetic fixtures) | Complete (pending Step 1 review) | 2026-12-13 | uncommitted (pre-git init) | Monorepo scaffolded, PRD/DECISIONS/TRACEABILITY/RELEASE_EVIDENCE written, Fixtures A–E + `two_tenant_adversarial` validated (8/8 unittest pass). |
| `G1` | Data foundation (Supabase schema, RLS, composite FKs, RBAC, ledger, CSV import, `T01`–`T04`, `T06`) | In progress | — | — | Migration 0001 + `T01` SQL suite authored; offline contract tests pass; live PostgreSQL execution of `T01` pending DB runtime (`psql`/`docker`/`supabase` not installed locally). |
| `G2` | Planning (events, timezones, forecast fallback, CP-SAT solver, `T05`, `T07`–`T09`) | Not started | — | — | Blocked on G1 |
| `G3` | Execution (atomic approval, cancel, safety invalidation, reconciliation, reports/audit, `T10`–`T13`) | Not started | — | — | Blocked on G2 |
| `G4` | Pilot-ready software (hosted synthetic demo, security scan, backup/restore drill, `T14`) | Not started | — | — | Blocked on G3 |
| `G5` | Authorized pilot (partner sign-off, food safety policy, shadow mode) | Not started | — | — | Requires external partner authorization |

---

## 2. Acceptance Test Evidence (`T01`–`T14`)

| Test ID | Status | Last Run Date | Command | Observed Result |
|---|---|---|---|---|
| `T01` | Pending live PG run | 2026-12-13 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t01_rls.sql` | Authored `tests/db/test_t01_rls.sql` + CI `postgres:16` job; offline static contract tests (`test_migration_0001_contract.py`) passed 6/6; live PostgreSQL run blocked locally (`psql`/`docker`/`supabase` not installed). |
| `T02` | Not run | — | — | Pending G1 schema & policy versioning |
| `T03` | Not run | — | — | Pending G1 ledger & unit validation |
| `T04` | Not run | — | — | Pending G1 ledger corrections |
| `T05` | Not run | — | — | Fixtures A & C defined in G0; eligibility & solver tests pending G1/G2 |
| `T06` | Not run | — | — | Pending G1 CSV preview/commit |
| `T07` | Not run | — | — | Pending G2 events/timezones |
| `T08` | Not run | — | — | Pending G2 forecasting |
| `T09` | Not run | — | — | Fixtures A–D defined in G0; CP-SAT solver tests pending G2 |
| `T10` | Not run | — | — | Fixture E defined in G0; DB concurrency tests pending G3 |
| `T11` | Not run | — | — | Pending G3 cancel/reconciliation |
| `T12` | Not run | — | — | Pending G3 post-approval hold invalidation |
| `T13` | Not run | — | — | Pending G3/G4 reporting & audit |
| `T14` | Not run | — | — | Pending G4 E2E, security & restore drill |

---

## 3. Chronological Verification Runs

### Run 1 — G0 Fixture Validation (2026-12-13)
- **Environment:** Windows, Python 3.15.2 (offline stdlib `unittest`; `pytest` / `ortools` / `fastapi` and `npm` dependencies not yet installed offline)
- **Commit SHA:** `uncommitted` (git repository not yet initialized)
- **Command:** `python -m unittest discover -s services/engine/tests -p "test_*.py" -v`
- **Result:** `Ran 8 tests in 0.005s — OK` (8 passed, 0 failed, 0 skipped)
- **Scope / Known Gaps:** Verifies structural integrity, integer unit types, absence of forbidden WasteOpt/PII terms, and PRD §6.6 numeric invariants for Fixtures A–E and `two_tenant_adversarial`. Does not yet test SQL migrations, RLS, or CP-SAT solver execution (scheduled for G1 and G2).

### Run 2 — G0 Cleanups & Migration 0001 Static Contract Verification (2026-12-13)
- **Environment:** Windows, Python 3.15.2 (local offline stdlib `unittest`; `psql`, `postgres`, `docker`, and `supabase` CLI are not installed on this host).
- **Commit SHA:** `uncommitted`
- **Command:** `python -m unittest discover -s services/engine/tests -p "test_*.py" -v`
- **Output:** `Ran 14 tests in 0.012s` — `OK` (8 fixture tests + 6 Migration 0001 contract tests passed; 0 failed, 0 skipped).
- **Scope / Known Gaps:** Confirms Migration 0001 DDL invariants (`ENABLE/FORCE ROW LEVEL SECURITY`, composite `(org_id, id)` FKs, `audit_events` `REVOKE` + `BEFORE UPDATE OR DELETE` trigger, `SECURITY DEFINER` `SET search_path = pg_catalog, public`, and `accept_invitation` server-side `sha256` + expiry/revocation/consumption checks). Live PostgreSQL execution of `tests/db/test_t01_rls.sql` (`T01`) has **not** run locally and remains required before marking `T01` passed or proceeding to Migrations 0002–0004.
