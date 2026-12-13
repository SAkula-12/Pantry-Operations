# PantryOpt — Decisions & Architecture Decision Records (ADRs)

**Baseline:** [docs/PRD.md](./PRD.md) (v1.0, December 13, 2026)  
**Rule:** No silent changes to safety rules, solver objective, required data, or release gates. Any change to P0 scope or invariants requires an updated ADR and founder review.

---

## 1. Product & Governance Decision Register (`D01`–`D09`)

Recorded from PRD §15.1:

| ID | Decision | Status | Operational & Engineering Implication |
|---|---|---|---|
| `D01` | Independent PantryOpt, no WasteOpt integration | Confirmed by founder | Single standalone repository; zero WasteOpt dependencies, schemas, links, or shared credentials. |
| `D02` | December 31, 2026 development deadline; PantryOpt first | Confirmed by founder | Release gates `G0`–`G4` prioritize P0 safety, tenant isolation, ledger integrity, and allocation math; P1/P2 defer cleanly without weakening P0. |
| `D03` | Aggregate cohort planning; no recipient records | Proposed engineering safeguard | No `recipients`/`clients` table in PostgreSQL; store aggregate household cohort counts only; reject beneficiary PII in CSV imports, logs, and APIs. |
| `D04` | Inventory ledger + transactional reservations | Proposed engineering baseline | Append-only `inventory_movements` is the sole physical balance source of truth; reservations are separate rows created/released inside atomic DB transactions. |
| `D05` | Fairness-first lexicographic solver | Proposed; validate with pilot | Sequential CP-SAT lexicographic optimization (max-min cohort coverage, then total packages, then FEFO cutoff rank & tie-breaks). |
| `D06` | Baseline forecasts with explicit confirmed-demand override | Proposed engineering baseline | Confirmed household counts always take precedence over forecast; advisory forecasts require chronological evaluation and explicit insufficient-data fallback. |
| `D07` | Single location and standardized package model for P0 | Proposed scope limit | One physical location per organization in P0; standardized household cohort package templates rather than individualized client-choice shopping. |
| `D08` | Invite-only controlled pilot, free initial access | Proposed operating model | No open public self-registration into existing tenants; single-use, expiring, revocable organization-scoped invitations. |
| `D09` | Real-world pilot gate separate from development deadline | Proposed release safeguard | `G4` (pilot-ready synthetic software) does not authorize real-data operation (`G5`); partner food-safety and data-sharing sign-off required before real records enter. |

---

## 2. Architecture Decision Records (ADRs)

### ADR-001: Independent Monorepo & Technology Stack

- **Status:** Accepted (G0 baseline)
- **Context:** PantryOpt needs a web BFF/UI, strict relational multi-tenant data integrity with RLS, and a fast exact integer optimization/forecasting compute engine while remaining simple, low-cost, and completely independent of WasteOpt.
- **Decision:**
  - Monorepo layout:
    - `apps/web/`: Next.js (App Router), TypeScript, Tailwind CSS. Server routes / BFF handle authenticated session resolution, input validation, and calls to PostgreSQL and internal compute. No privileged service secrets in browser bundles.
    - `services/engine/`: Python 3, FastAPI, OR-Tools CP-SAT, `pytest`. Internal-only compute service accepting validated, minimized JSON snapshots and returning structured plans/forecasts. It does **not** hold a privileged database service-role key or mutate inventory directly.
    - `supabase/migrations/`: Authoritative PostgreSQL DDL, RLS policies, composite tenant foreign keys, and transactional SQL/PLpgSQL functions.
    - `tests/fixtures/`: Deterministic synthetic fixtures (`A`–`E` + `two_tenant_adversarial`) shared across unit, solver, and DB integration suites.
- **Consequences:**
  - Clear security boundary: browser never talks directly to the compute engine (`POST /internal/*`) and never receives unvalidated solver output.
  - Python engine remains independently testable offline against deterministic fixtures.

---

### ADR-002: Tenant Isolation & Server-Enforced RBAC

- **Status:** Accepted (G0 baseline)
- **Context:** Multi-tenant nonprofit data requires strict cross-organization isolation (`ORG-01`, `T01`, PRD §10.1) and strict role separation (`admin`, `operator`, `planner`, `viewer` per PRD §3.2).
- **Decision:**
  1. **Composite Tenant Foreign Keys:** Every tenant-owned table includes `org_id uuid NOT NULL`. Every parent table exposes `UNIQUE (org_id, id)` (or primary key `(id)` + unique `(org_id, id)`), and every child foreign key references `(org_id, parent_id)` rather than `(parent_id)` alone. This makes cross-tenant relational links impossible even under SQL bugs or privileged functions.
  2. **Row Level Security (RLS):** RLS is enabled (and `FORCE ROW LEVEL SECURITY` where applicable) on every tenant-owned table and private storage bucket. Helper functions used in RLS policies (e.g., `auth_org_role(target_org_id)`) are `SECURITY DEFINER` with `SET search_path = pg_catalog, public`, minimal grants, and explicit `auth.uid()` membership verification.
  3. **Server-Enforced Role Matrix (PRD §3.2):**
     - `admin`: full org settings/policies/members/invitations, release holds/approve eligibility, approve/reserve/withdraw/cancel plans, finalize reconciliations, view/export, inventory & event operations.
     - `operator`: view org data, receive/adjust/quarantine stock, record draft reconciliation actuals. Cannot release holds, approve plans, or finalize reconciliations.
     - `planner`: view org data, create events/demand/draft scenarios, record draft reconciliation actuals, export aggregate reports. Cannot mutate inventory or approve plans.
     - `viewer`: read-only org data and aggregate exports.
  4. **Invitations:** Scoped to a single `org_id` and `role`, stored as a cryptographic `token_hash` (never plaintext token), single-use (`consumed_at`), expiring (`expires_at`), and revocable (`revoked_at`). Accepting an invite binds only to the authenticated user and cannot target another tenant.
  5. **No Beneficiary PII:** No `recipients` or `clients` table may exist. Cohort demand and observations store integer counts by `cohort_code` only.
- **Consequences:**
  - Defense in depth: both BFF authorization checks and PostgreSQL RLS + composite FKs enforce tenant and role boundaries.
  - Requires two-tenant adversarial test suite (`T01`) covering direct SQL/RLS access and API routes before inventory features ship.

---

### ADR-003: Integer Canonical Units & Exact Rational Conversions

- **Status:** Accepted (G0 baseline)
- **Context:** Floating-point arithmetic causes rounding drift, fractional sealed items, and phantom inventory (`INV-01`, `OPT-01`, PRD §6.2 & §7).
- **Decision:**
  1. **Discrete items (`piece`, `pack`, `can`, `box`)** are stored and allocated strictly as indivisible nonnegative integers (`bigint` / bounded integer). Zero, negative, or fractional quantities on discrete receipts are rejected (`T03`).
  2. **Divisible weight/volume units** (e.g., `lb`, `oz`, `kg`, `g`) convert into an organization-approved integer base canonical unit (e.g., `g` / milligrams where exact decimal resolution is configured) at receipt/definition time using exact rational numerator/denominator factors (`num / den`, reduced via GCD).
  3. **No cross-dimension inference:** Arbitrary conversions between incompatible dimensions (such as `piece` ↔ `lb`) are forbidden unless an explicit, admin-approved pack-weight mapping exists on a policy version; reporting (`REP-01`, `T13`) never sums incompatible canonical units into a single scalar.
  4. **Bounded solver coefficients:** Conversion multipliers `f[l,g]` passed to CP-SAT are validated as reduced positive integers within safe 64-bit bounds to avoid solver overflow.
- **Consequences:**
  - Ledger sums, reservations, and CP-SAT constraints remain exact integer arithmetic with zero floating-point drift.

---

### ADR-004: Append-Only Inventory Ledger & Transactional Reservations

- **Status:** Accepted (G0 baseline)
- **Context:** Stock balances must never become negative, disappear silently, or double-sell under concurrent approvals (`INV-04`, `APP-01`, `APP-02`, `REC-01`, `REC-02`, PRD §7.1).
- **Decision:**
  1. **Append-only physical ledger:** `inventory_movements` supports `receive`, `count_adjustment`, `distribution`, `discard`, and `correction`. Rows are immutable (`UPDATE`/`DELETE` denied by RLS and triggers); corrections append offsetting signed entries referencing the original movement.
  2. **Computed balances (no independent mutable balance field):**
     - `on_hand(lot) = SUM(signed_quantity)` over `inventory_movements` for that lot.
     - `reserved(lot) = SUM(quantity_base)` over `reservations` where `state = 'active'`.
     - `allocatable(lot) = on_hand(lot) - reserved(lot)` (only if `eligibility_status = 'eligible'` and cutoff rules pass; otherwise `0` allocatable).
     - Both `on_hand >= 0` and `on_hand - reserved >= 0` are enforced inside transactional DB functions; hold/release alters `eligibility_status`, never `on_hand`.
  3. **Atomic locking & concurrency (`T10`):** Critical mutations (approvals, movements reducing stock, hold/recall, reconciliation finalization) lock affected `lots` rows in deterministic `lot_id ASC` order (`SELECT ... FOR UPDATE`), verify `lots.revision` and `distribution_events.revision`, validate eligibility, and commit atomically.
  4. **Safety override (`REC-02`, `T12`):** Placing a `hold` or `recalled` status on any lot that has active reservations atomically invalidates the affected `allocation_runs` / `distribution_events` plan status, transitions active reservations on that plan to `released` (with reason/audit), and blocks fulfillment until a new valid plan is generated and approved.
  5. **Idempotency:** Transactional mutations require a tenant-scoped `idempotency_key`; identical payload retries return the stored receipt/result, while differing payloads with the same key return `409 Conflict`.
- **Consequences:**
  - Concurrency Fixture E and safety-hold invalidation (`T12`) are guaranteed structurally in PostgreSQL rather than relying on application-layer race-prone checks.

---

### ADR-005: Fairness-First Lexicographic CP-SAT Solver

- **Status:** Accepted (G0 baseline, pending G2 implementation & pilot policy confirmation)
- **Context:** Nonprofit food allocation requires transparent, reproducible, auditable math that balances equitable cohort coverage with throughput and FEFO safety (`OPT-01`–`OPT-03`, PRD §6).
- **Decision:**
  - Formulate single-event whole-package allocation in OR-Tools CP-SAT with integer decision variables:
    - `x[c] in [F[c], D[c]]`: complete packages allocated to cohort `c`.
    - `y[l, c, g] >= 0`: integer base-unit picks from eligible lot `l` for cohort `c`, group `g`, instantiated sparsely only where `E[l, g]` is explicitly approved.
  - Solve sequentially in 3 lexicographic stages (with budget cap 30s total, deterministic single-worker mode `num_search_workers=1` for reproducible fixtures, and bounded input caps: max 2,000 lots, 10 cohorts, 20 requirement groups, 50,000 variables):
    1. **Stage 1 (Fairness):** Maximize minimum scaled proportional coverage `z in [0, 10000]` subject to `10000 * x[c] >= z * D[c]` for all cohorts with `D[c] > 0`.
    2. **Stage 2 (Throughput):** Fix `z = z*` (only if Stage 1 proved optimal; otherwise return valid incumbent with `feasible_not_proven` without asserting subsequent optimality) and maximize `sum(x[c])`.
    3. **Stage 3 (FEFO & Mapping Preference):** Fix `z = z*` and `sum(x[c]) = P*` (if Stage 2 proved optimal) and minimize ordinal FEFO cutoff rank penalty across picks, breaking ties toward exact category mappings over substitutions and deterministic `(approved_cutoff_at, lot_id)` ordering.
  - **Independent Verification:** Every solver output is independently verified against all hard constraints (nonnegativity, `x[c] <= D[c]`, `x[c] >= F[c]`, lot supply conservation, exact requirement satisfaction, zero held/ineligible/expired lots) in Python before returning and again in DB/BFF before approval.
- **Consequences:**
  - Zero double-counting on shared supply (Fixture B), strict safety exclusion (Fixture C), strict floor infeasibility (Fixture D), and exact 80% equitable split (Fixture A).

---

## 3. Unresolved Pilot Assumptions & Open Questions (PRD §2.2, §15.1)

These items remain open for pilot discovery and **must not** be hard-coded as universal operational truths; real-data onboarding (`G5`) is gated on resolving them with the partner:

1. **Demand predictability:** Whether the pilot partner's household counts are fully known from referral rosters ahead of events or require advisory forecasting.
2. **Counting units:** Which physical units (`can`, `pack`, `case`, `lb`, `kg`) staff actually count and distribute.
3. **Package model fit:** Whether standardized packages by household size fit partner operations or whether client-choice rules dominate.
4. **Food safety authority & policy rules:** Exact partner-approved cutoffs, handling buffers, date-label rules (`best_by` vs `use_by` vs no-date items), storage classes, and substitution/allergen review boundaries.
5. **Fairness policy confirmation:** Whether max-min proportional coverage (`z` in bps) matches staff judgment or requires a versioned policy adjustment.
6. **Existing tool exports:** Whether exports from tools like PantrySoft match the CSV import schema without excessive manual entry.
7. **Hosting & retention commitments:** Final hosting budget, RPO/RTO targets, and audit/import retention windows approved prior to live use.
