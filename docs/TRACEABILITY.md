# PantryOpt — Requirements Traceability Matrix (v0.1 Baseline)

**Baseline:** [docs/PRD.md](./PRD.md) (v1.0, December 13, 2026)  
**Scope:** All P0 requirements (`ORG-01` through `AUD-01`) mapped to Release-Blocking Acceptance Tests (`T01`–`T14`) and Release Gates (`G0`–`G5`).  
**Rule:** Every P0 requirement is release-blocking. No ticket or gate may be marked complete without runnable test evidence recorded in [docs/RELEASE_EVIDENCE.md](./RELEASE_EVIDENCE.md).

---

## 1. P0 Requirements to Acceptance Tests & Gates

| Req ID | PRD Section | Requirement Summary | Acceptance Condition (PRD §4) | Release Gate | Linked Acceptance Test(s) | Primary Verification Layer(s) | Current Status |
|---|---|---|---|---|---|---|---|
| `ORG-01` | §4, §3.2, §10.1 | Create organization, IANA time zone, name and units; invite members | Invitation cannot enroll user into another tenant; roles enforced server-side | G1 | `T01`, `T14` | PostgreSQL RLS + composite FK tests, BFF authz tests, `two_tenant_adversarial` fixture | Pending (G1) |
| `ORG-02` | §4, §7 | Versioned category, eligibility and package settings | Existing plans retain historical policy versions; change triggers review | G1 | `T02`, `T14` | Schema constraint tests, policy version immutability & plan invalidation integration tests | Pending (G1) |
| `INV-01` | §4, §7.1 | Receive stock as individually traceable lots | Positive exact quantity, product, category, unit, received date, eligibility state; durable receipt movement | G1 | `T03`, `T14` | DB ledger triggers/RPC tests, integer unit checks | Pending (G1) |
| `INV-02` | §4, §7.2 | Record dates and storage status | Date type captured separately from date; missing policy-required fields cause hold; no guessed dates | G1 | `T03`, `T14` | DB check constraints, eligibility rule unit & integration tests | Pending (G1) |
| `INV-03` | §4, §7.1 | Search/filter inventory by category, date, status and available amount | Available = on-hand minus active reservations; held stock distinguished | G1 | `T04`, `T14` | Ledger view/query tests, inventory API integration tests | Pending (G1) |
| `INV-04` | §4, §7.1 | Authorized count correction, damage, discard, hold/release | Reason and actor recorded; negative balances rejected; movements immutable | G1 | `T04`, `T14` | DB append-only & balance invariant tests, RBAC tests | Pending (G1) |
| `INV-05` | §4, §6.2, §7.2 | Event-specific availability and FEFO picking | Ineligible, held, expired-by-policy, recalled and reserved stock excluded; stable ordering | G1 / G2 | `T02`, `T05`, `T14` | Eligibility/cutoff unit tests, Fixture A & C, DB availability query tests | Pending (G1/G2) |
| `IMP-01` | §4, §4.2 | CSV template, preview, validation and row errors | Preview is read-only; invalid rows block commit; exact reimport is idempotent | G1 | `T06`, `T14` | CSV parser unit tests, DB atomic batch commit & idempotency key tests | Pending (G1) |
| `IMP-02` | §4, §4.2 | Import historical aggregate demand and inventory receipts | Unknown units/categories require mapping or rejection; no recipient PII | G1 | `T06`, `T14` | CSV schema validation tests, PII/unknown-category rejection tests | Pending (G1) |
| `EVT-01` | §4, §7 | Create event, local start/end time, cohort counts and package templates | Required fields validated; UTC stored and local displayed; no negative counts | G2 | `T07`, `T14` | Event schema & timezone validation tests | Pending (G2) |
| `EVT-02` | §4, §5.2 | Select confirmed, manual-estimate or forecast demand source | Source and as-of time displayed; confirmed demand never overwritten by AI | G2 | `T07`, `T14` | Demand precedence unit & integration tests | Pending (G2) |
| `EVT-03` | §4, §6.5 | Calculate event shortages and coverage | Show required/eligible/allocated quantities by requirement group, units and unmet amounts | G2 | `T09`, `T14` | Shortage diagnostic unit tests, Fixtures A–D | Pending (G2) |
| `ML-01` | §4, §5.3–5.4 | Generate baseline demand forecast with provenance | Chronological historical evaluation; insufficient data yields fallback, not fabricated accuracy | G2 | `T08`, `T14` | Forecast fixture (median=93), rolling-origin chronological split tests | Pending (G2) |
| `ML-02` | §4, §5.2 | Distinguish attendance, served counts and known unmet demand | Served-only data is explicitly labeled and not presented as true demand | G2 | `T08`, `T14` | Forecast demand semantics unit tests | Pending (G2) |
| `OPT-01` | §4, §6.3 | Generate feasible aggregate package allocation | All hard constraints checked independently; no negative, fractional discrete items, or excess allocations | G2 | `T09`, `T14` | OR-Tools CP-SAT solver tests, Fixtures A–D, randomized property/invariant tests | Pending (G2) |
| `OPT-02` | §4, §6.5 | Compare at least confirmed/expected and manual high-demand scenarios | Scenarios never reserve stock; display assumptions and solver status | G2 | `T09`, `T14` | Scenario API & solver status validation tests | Pending (G2) |
| `OPT-03` | §4, §6.4–6.5 | Explain results and shortages | Show cohorts, package fulfillment, eligible substitutions, lot picks and reason codes | G2 | `T09`, `T14` | Solver diagnostics & explanation output tests | Pending (G2) |
| `APP-01` | §4, §6.7 | Approve current plan and reserve exact lots | Atomic transaction; stale revisions and insufficient stock reject with actionable message | G3 | `T10`, `T14` | Fixture E concurrency tests, DB row-lock & revision check tests | Pending (G3) |
| `APP-02` | §4, §6.7 | Withdraw or cancel approved plan | Releases reservations exactly once; records reason and actor | G3 | `T11`, `T14` | Transactional withdraw/cancel & idempotency tests | Pending (G3) |
| `REC-01` | §4, §6.7, §7.1 | Record actual distribution and reconcile | Actual quantities may not exceed reservation without a new approved allocation; unused stock released | G3 | `T11`, `T14` | Atomic reconciliation tests (reserve 10, distribute 8, release 2) | Pending (G3) |
| `REC-02` | §4, §6.7, §10.2 | Handle safety hold after approval | Invalidate affected plan, release its reservations and block fulfillment until reapproved | G1 / G3 | `T05`, `T12`, `T14` | Hold-on-reserved-lot DB trigger/RPC invalidation tests | Pending (G3) |
| `REP-01` | §4, §4.2, §9.2 | Dashboard and aggregate CSV export | Metrics computed from database; forecasts/actuals/demo data distinctly labeled | G3 / G4 | `T13`, `T14` | Ledger metric reproducibility tests, unit separation checks, CSV formula-escape tests | Pending (G3/G4) |
| `AUD-01` | §4, §7.1, §10.1 | Audit log for mutations, approvals and policy changes | Actor, tenant, timestamps, action, object reference and reason; no secrets or recipient PII | G1 / G3 | `T01`, `T13`, `T14` | Append-only audit tests, redaction checks, cross-tenant audit isolation | Pending (G1/G3) |

---

## 2. Acceptance Tests (`T01`–`T14`) Cross-Reference

| Test ID | Test Name | Linked Requirements | Pass Criterion (PRD §12.2) | Synthetic Fixture(s) | Target Gate |
|---|---|---|---|---|---|
| `T01` | Tenant and invitation isolation | `ORG-01`, `AUD-01` | Tenant A cannot read/write Tenant B even using known IDs; expired/reused/revoked invites fail (`ADV-01`–`ADV-06` in `tests/db/test_t01_rls.sql`; `ADV-07`–`ADV-09` role-matrix denials enforced at `auth_org_role()` DB layer in `T01`, then via `receive_lot`/`set_lot_eligibility` RPCs & BFF in `T03`/`T05` and `approve_plan` in `T10`) | `two_tenant_adversarial` | G1 |
| `T02` | Policy versioning | `ORG-02`, `INV-05` | Old plans retain version; affected approved plan invalidated on policy change | `two_tenant_adversarial` / policy fixture | G1 / G3 |
| `T03` | Receipts and units | `INV-01`, `INV-02` | 10 received pieces = 10 on hand; 0/negative/fractional discrete quantities rejected; unknown date on hold | Ledger unit fixture | G1 |
| `T04` | Ledger and physical correction | `INV-03`, `INV-04` | Correction audited; insufficient stock never hidden; reservations remain consistent | Ledger correction fixture | G1 |
| `T05` | Safe eligibility and FEFO | `INV-05`, `REC-02` | Excluded lot not chosen; earlier approved cutoff preferred when otherwise equivalent; new hold invalidates plan | `fixture_a`, `fixture_c` | G1 / G2 |
| `T06` | Import and retry | `IMP-01`, `IMP-02` | Preview makes no changes; commit exactly once; changed duplicate conflicts; one invalid row blocks batch | CSV import fixture | G1 |
| `T07` | Timezone and event validation | `EVT-01`, `EVT-02` | Local times render correctly, invalid dates/cohorts rejected; confirmed count overrides forecast | Event/timezone fixture | G2 |
| `T08` | Forecast semantics | `ML-01`, `ML-02` | Fixture `[80,85,90,95,100,105]` trailing median = `93` (half-up); no interval when evidence insufficient; served-only proxy labeled; chronological split | Forecast history fixture | G2 |
| `T09` | Optimization math | `OPT-01`, `OPT-02`, `OPT-03`, `EVT-03` | Fixtures A–D pass; fairness and shared-stock logic correct; invalid or infeasible scenarios not approvable | `fixture_a`, `fixture_b`, `fixture_c`, `fixture_d` | G2 |
| `T10` | Concurrency and stale approval | `APP-01` | Fixture E passes; simultaneous approval cannot oversell; stale inventory revision rejects | `fixture_e` | G3 |
| `T11` | Cancel and actual reconciliation | `APP-02`, `REC-01` | Reserve 10, distribute 8, release 2; on-hand decreases by 8 only; retry changes nothing | Reconciliation fixture | G3 |
| `T12` | Safety after approval | `REC-02` | Hold on reserved lot invalidates plan and prevents stale pick list fulfillment | `fixture_c` / post-approval hold fixture | G3 |
| `T13` | Reports and audit | `REP-01`, `AUD-01` | Metrics reproduce from ledger/actuals; incompatible units never combined; export escaped; audit captures actors | Report/audit fixture | G3 / G4 |
| `T14` | Reliability and access | All P0 (`ORG-01`..`AUD-01`) | Full E2E passes with keyboard/mobile, no critical/high exploitable security issue, restore verified or live-use blocked | Full synthetic suite | G4 |

---

## 3. Release Gates Overview

| Gate | Name | Exit Requirements | Current Status |
|---|---|---|---|
| **G0** | Development baseline | Scope, schema plan, data contracts, ADRs, traceability matrix, and deterministic synthetic fixtures A–E + two-tenant adversarial fixture committed; monorepo initialized | In progress (Step 1) |
| **G1** | Data foundation | Auth, RBAC, tenant isolation (`T01`), policy versioning (`T02`), ledger & unit validation (`T03`, `T04`), eligibility (`T05` DB), CSV import (`T06`), and audit (`AUD-01`) tests pass | Planned next |
| **G2** | Planning | Event/timezone (`T07`), deterministic forecast fallback (`T08`), CP-SAT solver + shortage diagnostics (`T09`, Fixtures A–D) pass | Not started |
| **G3** | Execution | Approval/reservation concurrency (`T10`, Fixture E), cancel/reconciliation (`T11`), safety hold invalidation (`T12`), reports/audit (`T13`) pass | Not started |
| **G4** | Pilot-ready software | Hosted app, synthetic demo, security scan clean, backup/restore drill verified, all P0 acceptance tests (`T01`–`T14`) pass | Not started |
| **G5** | Authorized pilot | Partner authorization, data sharing & food safety policy approved, baseline metrics, shadow-mode review accepted | Not started (out of band) |
