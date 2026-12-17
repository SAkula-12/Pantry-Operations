# PantryOpt — Release Evidence Log

**Baseline:** [docs/PRD.md](./PRD.md) (v1.0)  
**Rule:** A developer or agent must **never** claim a ticket, acceptance test (`T01`–`T14`), or release gate (`G0`–`G5`) is complete without exact runnable command, environment, output, and pass/fail evidence recorded below.

---

## 1. Release Gate Status Summary

| Gate | Description | Status | Verified Date | Commit / Ref | Notes |
|---|---|---|---|---|---|
| `G0` | Development baseline (monorepo, PRD, traceability, ADRs, deterministic synthetic fixtures) | Complete (pending Step 1 review) | 2026-12-13 | uncommitted (pre-git init) | Monorepo scaffolded, PRD/DECISIONS/TRACEABILITY/RELEASE_EVIDENCE written, Fixtures A–E + `two_tenant_adversarial` validated (8/8 unittest pass). |
| `G1` | Data foundation (Supabase schema, RLS, composite FKs, RBAC, ledger, CSV import, `T01`–`T04`, `T06`) | Complete (DB foundation) | 2026-12-13 | `fca7823` | `postgres-g1` (`T01`–`T06` + `ADV-07`, `ADV-09`), `fixtures-and-engine`, and `web-checks` all PASSED in GitHub Actions CI. |
| `G2` | Planning (events, timezones, forecast fallback, CP-SAT solver, `T05`, `T07`–`T09`) | Complete | 2026-12-14 | `80e9e9f` | `T05`, `T07`, `T08`, `T09` all PASSED across Python `pytest` and PostgreSQL 16 CI #5. |
| `G3` | Execution (atomic approval, cancel, safety invalidation, reconciliation, reports/audit, `T10`–`T13`) | Complete | 2026-12-14 | `e928dbb` | `T10`–`T13` all PASSED across PostgreSQL 16 (`postgres-g1-g3`) and `csv.test.ts` (`web-checks`) in CI #6. |
| `G4` | Pilot-ready software (hosted synthetic demo, security scan, backup/restore drill, `T14`) | Software P0 verified (pending hosting approval & restore drill) | 2026-12-17 | `babf37d` | All P0 acceptance tests `T01`–`T14` verified in CI #8; hosting deployment & isolated restore drill pending founder hosting approval; live real-data use blocked until G5. |
| `G5` | Authorized pilot (partner sign-off, food safety policy, shadow mode) | Not started | — | — | Requires external partner authorization |

---

## 2. Acceptance Test Evidence (`T01`–`T14`)

| Test ID | Status | Last Run Date | Command | Observed Result |
|---|---|---|---|---|
| `T01` | PASSED | 2026-12-13 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t01_rls.sql` (GitHub Actions CI #1, commit `68829cd`) | `PostgreSQL T01 Tenant Isolation & RLS: PASSED (20s)` on PostgreSQL 16; `Engine & Deterministic Fixtures: PASSED (27s)`. |
| `T02` | PASSED | 2026-12-13 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t02_t06_g1.sql` (GitHub Actions CI, commit `fca7823`) | `postgres-g1` PASSED on PostgreSQL 16. |
| `T03` | PASSED | 2026-12-13 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t02_t06_g1.sql` (GitHub Actions CI, commit `fca7823`) | `postgres-g1` PASSED on PostgreSQL 16 (includes `ADV-09` viewer receipt denial). |
| `T04` | PASSED | 2026-12-13 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t02_t06_g1.sql` (GitHub Actions CI, commit `fca7823`) | `postgres-g1` PASSED on PostgreSQL 16. |
| `T05` | PASSED | 2026-12-13 | `psql ... -f tests/db/test_t02_t06_g1.sql` (`fca7823`) & `pytest -v` (`8e95e37`) | DB FEFO/eligibility (`fca7823`) and CP-SAT FEFO/held-lot exclusion (`8e95e37`) both PASSED. |
| `T06` | PASSED | 2026-12-13 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t02_t06_g1.sql` (GitHub Actions CI, commit `fca7823`) | `postgres-g1` PASSED on PostgreSQL 16 (atomic rollback, exact reimport idempotency, changed-payload conflict). |
| `T07` | PASSED | 2026-12-14 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t07_t10_t12_g2_g3.sql` (CI #5, `80e9e9f`) | `postgres-g1-g3` PASSED on PostgreSQL 16. |
| `T08` | PASSED | 2026-12-13 | `pytest -v` (GitHub Actions CI #3, commit `8e95e37`) | `fixtures-and-engine` PASSED (0 skipped): `test_forecasting.py` + `/internal/forecast`. |
| `T09` | PASSED | 2026-12-13 | `pytest -v` (GitHub Actions CI #3, commit `8e95e37`) | `fixtures-and-engine` PASSED (0 skipped): Fixtures A–D, 25 randomized instances vs exhaustive search, `/internal/allocate`. |
| `T10` | PASSED | 2026-12-14 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t07_t10_t12_g2_g3.sql` (CI #5, `80e9e9f`) | `postgres-g1-g3` PASSED (Fixture E concurrency, stale revision, `ADV-08` planner denial). |
| `T11` | PASSED | 2026-12-14 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t07_t10_t12_g2_g3.sql` (CI #5, `80e9e9f`) | `postgres-g1-g3` PASSED (cancel release once, `10 -> 8 -> 2` reconciliation, retry idempotency). |
| `T12` | PASSED | 2026-12-14 | `psql -h 127.0.0.1 -U postgres -d pantryopt_test -v ON_ERROR_STOP=1 -f tests/db/test_t07_t10_t12_g2_g3.sql` (CI #5, `80e9e9f`) | `postgres-g1-g3` PASSED (post-approval hold invalidates run, releases reservations, blocks reconciliation). |
| `T13` | PASSED | 2026-12-14 | `psql ... -f tests/db/test_t13_reports_audit.sql` & `node --test tests/csv.test.ts` (CI #6, `e928dbb`) | `postgres-g1-g3` (`T13` unit separation & admin audit) and `web-checks` (`csv.test.ts`) PASSED. |
| `T14` | PASSED | 2026-12-17 | `node --test tests/t14_e2e_smoke.mjs`, `npm run build`, `npm audit --audit-level=high` (CI #8, `babf37d`) | All P0 checks (`postgres-g1-g3`, `fixtures-and-engine`, `web-checks` including `t14_e2e_smoke.mjs` & `npm audit` 0 vulns) PASSED in CI #8; hosting & restore drill pending founder approval. |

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

### Run 5 — GitHub Actions CI Live PostgreSQL 16 `G1` Verification (2026-12-13)
- **Environment:** GitHub Actions `ubuntu-latest`, PostgreSQL 16 service container, Python 3.12, Node 22 (`https://github.com/SAkula-12/Pantry-Operations/actions`)
- **Commit SHA:** `fca7823`
- **Jobs & Output:**
  - `postgres-g1` (`T01`–`T06` + `ADV-07`, `ADV-09`): **PASSED**
  - `fixtures-and-engine`: **PASSED**
  - `web-checks`: **PASSED**

### Run 6 — G2 Forecasting & Allocator Validator Local Verification (2026-12-13)
- **Environment:** Windows, Python 3.15.2 (offline stdlib `unittest`; `ortools`/`fastapi` not installed locally)
- **Commit SHA:** `uncommitted` (queued for G2 engine commit & CI Python 3.12 `pytest`)
- **Command:** `python -m unittest discover -s services/engine/tests -p "test_*.py" -v`
- **Output:** `Ran 33 tests in 0.031s` — `OK (skipped=8)` (25 passed: 8 fixture + 10 migration contract + 4 `T08` forecasting + 3 allocator validator/bounds; 8 skipped: 5 CP-SAT + 3 FastAPI endpoint tests pending CI Python 3.12 run).

### Run 7 — GitHub Actions CI #3 G2 Planning Engine Verification (2026-12-13)
- **Environment:** GitHub Actions `ubuntu-latest`, Python 3.12 (`pytest` with `ortools==9.11.4210`, `fastapi==0.115.6`), PostgreSQL 16, Node 22
- **Run URL:** https://github.com/SAkula-12/Pantry-Operations/actions/runs/49200337255
- **Commit SHA:** `8e95e37`
- **Jobs & Output:**
  - `fixtures-and-engine` (`pytest` with OR-Tools + FastAPI, 0 skipped): **PASSED**
  - `postgres-g1`: **PASSED**
  - `web-checks`: **PASSED** (31s total)

### Run 8 — GitHub Actions CI #5 Live PostgreSQL 16 `G1–G3` Verification (2026-12-14)
- **Environment:** GitHub Actions `ubuntu-latest`, PostgreSQL 16 service container, Python 3.12, Node 22 (`https://github.com/SAkula-12/Pantry-Operations/actions`)
- **Commit SHA:** `80e9e9f`
- **Jobs & Output:**
  - `postgres-g1-g3` (`T01`–`T07`, `T10`–`T12`): **PASSED**
  - `fixtures-and-engine`: **PASSED**
  - `web-checks`: **PASSED** (24s total)

### Run 9 — GitHub Actions CI #6 `T13` & BFF Verification (2026-12-14)
- **Environment:** GitHub Actions `ubuntu-latest`, PostgreSQL 16, Python 3.12, Node 22 (`https://github.com/SAkula-12/Pantry-Operations/actions`)
- **Commit SHA:** `e928dbb`
- **Jobs & Output:**
  - `postgres-g1-g3` (including `T13`): **PASSED**
  - `fixtures-and-engine`: **PASSED**
  - `web-checks` (including `csv.test.ts`): **PASSED** (31s total)

### Run 10 — Gate G4 BFF, Staff UI, Security Audit & Build Verification (2026-12-14)
- **Environment:** Windows, Node v26.13.1, Next.js 16.5.1, Python 3.15.2
- **Commit SHA:** `uncommitted` (queued for CI on push)
- **Commands & Output:**
  - `node --test tests/*.test.ts`: **5 passed, 0 failed** (`csv.test.ts`, `errors.test.ts`, `imports.test.ts`)
  - `npm.cmd run typecheck` (`tsc --noEmit`): **PASSED** (0 errors)
  - `npm.cmd run lint` (`eslint src tests`): **PASSED** (0 errors, 0 warnings)
  - `npm.cmd run build` (`next build`): **PASSED** (24 `/api/v1` routes + 6 UI pages compiled)
  - `npm.cmd audit --audit-level=high`: **PASSED** (`found 0 vulnerabilities`)
  - `python -m unittest discover -s services/engine/tests -p "test_*.py" -v`: **30 passed, 8 skipped** (`ortools`/`fastapi` run in CI Python 3.12)

### Run 11 — GitHub Actions CI #7 Full Stack Verification (2026-12-14)
- **Environment:** GitHub Actions `ubuntu-latest`, PostgreSQL 16, Python 3.12, Node 22 (`https://github.com/SAkula-12/Pantry-Operations/actions`)
- **Commit SHA:** `5895037`
- **Jobs & Output:**
  - `postgres-g1-g3`: **PASSED**
  - `fixtures-and-engine`: **PASSED**
  - `web-checks` (`npm ci`, `node --test`, `typecheck`, `lint`, `build`, `npm audit`): **PASSED** (28s total)

### Run 12 — `T14` E2E/UI Smoke, Accessibility & Operations Documentation (2026-12-14)
- **Environment:** Windows, Node v26.13.1, Next.js 16.5.1, Python 3.15.2
- **Commit SHA:** `uncommitted` (queued for CI on push)
- **Commands & Output:**
  - `node --test tests/*.test.ts`: **5 passed, 0 failed**
  - `node --test tests/t14_e2e_smoke.mjs`: **2 passed, 0 failed** (live Next.js server SSR `200` on `/`, `/orgs/.../overview?demo=1`, `/inventory`, `/events`, `/reports`, `/settings`; `SYNTHETIC DEMO DATA` banner; `Skip to main content` & `focus-visible:ring-2`; `overflow-x-auto` & `scope="col"`; `401 UNAUTHORIZED` on unauthenticated `/api/v1/*`; zero WasteOpt or `SUPABASE_SERVICE_ROLE_KEY` references)
  - `npm.cmd run typecheck` & `npm.cmd run lint`: **PASSED** (0 errors)
  - `python -m unittest discover -s services/engine/tests -p "test_*.py" -v`: **30 passed, 8 skipped** (`ortools`/`fastapi` run in CI)
- **Gate Boundary:** Real-data operation remains **blocked** until Gate G5 (partner authorization, food safety policy approval, and verified backup/restore drill on the target host per [docs/OPERATIONS.md](./OPERATIONS.md)).

### Run 13 — GitHub Actions CI #8 Full P0 Acceptance Verification (`T01`–`T14`) (2026-12-17)
- **Environment:** GitHub Actions `ubuntu-latest`, PostgreSQL 16, Python 3.12, Node 22 (`https://github.com/SAkula-12/Pantry-Operations/actions`)
- **Commit SHA:** `babf37d`
- **Jobs & Output:**
  - `postgres-g1-g3` (`T01`–`T07`, `T10`–`T13`): **PASSED**
  - `fixtures-and-engine` (`T08`, `T09` + migration contract tests): **PASSED**
  - `web-checks` (`unit tests`, `t14_e2e_smoke.mjs`, `typecheck`, `lint`, `build`, `npm audit`): **PASSED**
- **Release Gate Status:** Software P0 verification (`T01`–`T14`) is complete. Hosting deployment and the isolated backup/restore drill remain pending founder hosting approval; live real-data use remains blocked until Gate G5.
