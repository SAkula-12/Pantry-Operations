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
| `T01` | PASSED | 2026-12-13 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t01_rls.sql` (GitHub Actions CI #1, commit `68829cd`) | `PostgreSQL T01 Tenant Isolation & RLS: PASSED (20s)` on PostgreSQL 16; `Engine & Deterministic Fixtures: PASSED (27s)`. |
| `T02` | Pending CI PG run | — | `psql ... -f tests/db/test_t02_t06_g1.sql` | Migration 0002 + `T02` SQL test authored; offline contract tests pass; awaiting CI PostgreSQL 16 run. |
| `T03` | Pending CI PG run | — | `psql ... -f tests/db/test_t02_t06_g1.sql` | Migration 0003 + `T03` SQL test authored; offline contract tests pass; awaiting CI PostgreSQL 16 run. |
| `T04` | Pending CI PG run | — | `psql ... -f tests/db/test_t02_t06_g1.sql` | Migration 0003 + `T04` SQL test authored; offline contract tests pass; awaiting CI PostgreSQL 16 run. |
| `T05` | Pending CI PG run | — | `psql ... -f tests/db/test_t02_t06_g1.sql` | Migration 0003 + `T05` DB FEFO/eligibility SQL test authored; solver portion pending G2. |
| `T06` | Pending CI PG run | — | `psql ... -f tests/db/test_t02_t06_g1.sql` | Migration 0004 + `T06` atomic batch & idempotency SQL test authored; awaiting CI PostgreSQL 16 run. |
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
### Run 3 — GitHub Actions CI #1 Live PostgreSQL 16 `T01` Verification (2026-12-13)
- **Environment:** GitHub Actions `ubuntu-latest`, PostgreSQL 16 service container, Python 3.12 (`https://github.com/SAkula-12/Pantry-Operations/actions`)
- **Commit SHA:** `68829cd`
- **Jobs & Output:**
  - `PostgreSQL T01 Tenant Isolation & RLS`: **PASSED (20s)** (`psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t01_rls.sql`)
  - `Engine & Deterministic Fixtures`: **PASSED (27s)**
  - `Web Lint & Typecheck`: **FAILED (10s)** — `actions/setup-node@v4` failed resolving `apps/web/package-lock.json` for npm cache (fixed in subsequent commit).

### Run 4 — Migrations 0002–0004 Local Static Contract Verification (2026-12-13)
- **Environment:** Windows, Python 3.15.2 (offline stdlib `unittest`)
- **Commit SHA:** `uncommitted` (prior to G1 Migrations 0002–0004 commit)
- **Command:** `python -m unittest discover -s services/engine/tests -p "test_*.py" -v`
- **Output:** `Ran 18 tests in 0.054s` — `OK` (8 fixture tests + 6 Migration 0001 contract tests + 4 Migrations 0002–0004 contract tests passed; 0 failed, 0 skipped).
- **Scope / Known Gaps:** Live PostgreSQL 16 verification of `T02`–`T06` (`tests/db/test_t02_t06_g1.sql`) is queued for GitHub Actions `postgres-g1` on push.
