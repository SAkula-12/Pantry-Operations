# PantryOpt — Product Requirements Document

**Version:** 1.0 | **Date:** December 13, 2026 | **Status:** Development baseline, pending pilot validation  
**Owner:** Founder / product lead | **Release:** Pilot-ready MVP (v0.1) | **Deadline:** December 31, 2026  
**Product:** Independent nonprofit operations and food allocation decision-support application

> **Release decision:** Build a narrow, reliable inventory-to-distribution workflow, with a mathematically constrained allocation engine as the flagship capability. Deliver a deployed, tested MVP by December 31; do not claim operational impact until a real pilot measures it. Do not integrate WasteOpt, build a donation marketplace, or automate food safety decisions.

## Contents

1. Product strategy and scope
2. Evidence, assumptions and discovery
3. Users, access and core workflows
4. Functional requirements
5. Forecasting and uncertainty specification
6. Allocation optimization specification
7. Data model and integrity rules
8. API and architecture
9. UX and accessibility
10. Security, privacy and food safety
11. Nonfunctional requirements
12. Testing and acceptance
13. Development plan and release gates
14. Pilot, distribution and impact measurement
15. Risks, decisions and change control
16. References and implementation handoff

---

## 1. Product strategy and scope

### 1.1 Vision

Help nonprofit food distribution organizations make better decisions about scarce food, uncertain donations and distribution demand. PantryOpt translates existing records into safe, explainable, feasible plans that staff can approve and execute. Its differentiation hypothesis is decision support, not a replacement for all pantry software.

### 1.2 Problem

A pantry needs to know what food can be used at its next event, what households require, whether enough food is available, what substitutions are permitted, and how to allocate stock without wasting eligible short-dated inventory or unfairly depriving households. Manual planning may be slow, and unpredictable supply can make a previously feasible plan obsolete. These are plausible problems, not established facts about any specific organization.

### 1.3 Value proposition

Import inventory and aggregate demand, configure package rules, preview expected shortages, generate a reproducible allocation plan, approve it, and record actual distribution. Show the reason for each recommendation, including shortages and uncertainty. A staff member should be able to use the system without understanding the mathematics.

**North star:** more complete, organization-approved household packages delivered from eligible inventory, without compromising safety or fairness. Track waste and planning time as companion metrics; do not optimize one metric in isolation.

### 1.4 Scope and priorities

P0 = release-blocking; P1 = only after all P0 gates pass; P2 = post-MVP discovery or development. The founder may reduce P1/P2 scope without moving the deadline. Never waive P0 safety, correctness or tenant isolation to meet a date.

| Capability | Priority | Boundary |
|---|---|---|
| Invite-only organization access, roles and setup | P0 | One location per organization; multiple isolated organizations supported |
| Inventory lots, movements, eligibility and expiry review | P0 | Manual entry and CSV, no automatic safety certification |
| Distribution events and package templates | P0 | Aggregate household cohorts, not individual clients |
| Confirmed demand and baseline forecasting | P0 | Forecast optional when demand is known; safe fallback |
| Shortage analysis, scenarios and allocation solver | P0 | Single event, whole-package planning, explicit unmet demand |
| Approve, reserve, cancel and reconcile actual distribution | P0 | Transactional inventory updates and audit history |
| Basic dashboard, CSV export, demo organization | P0 | No fabricated production data |
| Unconfirmed donation forecasting, advanced models | P1 | Separate projections, never counted as stock |
| Enhanced reports, uncertainty charts, historical comparisons | P1 | Only after core functionality is verified |
| Volunteer scheduling, multiple locations, transfers | P2 | Requires discovery and new constraints |
| Donor CRM, client registration, POS/third-party integrations | P2 | Not necessary for first pilot |
| Restaurant forecasting, WasteOpt, marketplace, delivery routing | Out | Separate product; no integration required |

Other exclusions: payments, native apps, external AI processing of client records, public recipient portal, automated purchasing, automated donor outreach, barcode scanning, prepared-meal production or recipe planning, medical/nutritional personalization, automatic discard decisions, and GPU infrastructure. Client-choice pantries may use inventory and aggregate planning features, but the package optimizer is initially designed for standardized packages, not individualized shopping.

## 2. Evidence, assumptions and discovery

### 2.1 Verified context

Meals by Grace describes Sunday service for Forsyth County and Thursday service for Dawson County [1]. A regional food bank directory describes its Sunday delivery program as referral-based [2]. Consequently, demand may already be known from a roster: the application must accept confirmed aggregate counts and not force forecasting. This prospective partner has not confirmed participation. Do not assume that Sunday is its only distribution program, that it has waste issues, or that it needs to replace its existing software.

PantrySoft already offers donation and inventory tracking [3]. Inventory tracking is not a novel market differentiator by itself. A lightweight optimization layer using exports from existing systems is a hypothesis to validate; competitor feature overlap and willingness to adopt remain unverified.

FDA guidance on donated food emphasizes appropriate handling, labeling, temperature control, records and compliance with local requirements [4]. Date labels do not all have the same safety meaning [5]. PantryOpt will rely on an authorized organization's reviewed policies rather than treating every printed date as a universal expiration rule.

### 2.2 Discovery before using real data

Contact the prospective pilot during development, not after completion. Ask for a 20–30 minute conversation and a walkthrough of current processes. Never request a client roster or private addresses. Request anonymized aggregates or synthetic examples first.

| Question | What it changes |
|---|---|
| Is each event's household count known beforehand? How are no-shows or unserved households recorded? | Whether demand forecasting has value; how demand is labeled |
| What is counted: individual cans, cases, pounds or packages? | Units, conversions and import schema |
| Are packages standardized by household size or client choice? What substitutions are acceptable? | Solver formulation and whether whole-package planning fits |
| Who determines that each lot is eligible? What cutoff, storage and recall rules apply? | Policy configuration and authorized review |
| How are incoming donations, existing stock, reservations and actual distributions recorded? | Ledger, imports and reconciliation |
| What decisions take the most time? What shortages or waste are actually measured? | Product priorities and baseline metrics |
| What tools are already used? Are exports available? | Integration boundary and differentiation |
| Who can approve a plan? Would a parallel pilot be acceptable? | Role configuration and pilot gate |

**Discovery gate:** by December 16, attempt to schedule interviews; document responses if received. If no organization responds, continue building with labeled synthetic data and keep real-data access and operational rollout gated. Any discovery contradicting the package model should trigger scope review, not unsupported product claims.

## 3. Users, access and core workflows

### 3.1 Personas

| Persona | Job to be done |
|---|---|
| Administrator / director | Configure policies, members, package rules, approve plans, review impact |
| Inventory operator | Receive, inspect, count and reconcile stock; flag questionable lots |
| Distribution planner | Enter aggregate demand, compare scenarios, propose and review plans |
| Read-only reviewer | Review approved records and aggregate reports without changing operations |

### 3.2 Role matrix

| Action | Admin | Operator | Planner | Viewer |
|---|---|---|---|---|
| View organization data | Yes | Yes | Yes | Yes |
| Manage membership/settings/policies | Yes | No | No | No |
| Receive, adjust, quarantine stock | Yes | Yes | No | No |
| Release hold / approve eligibility | Yes | No | No | No |
| Create event, demand, draft plan | Yes | No | Yes | No |
| Approve/reserve/cancel approved plan | Yes | No | No | No |
| Record actual counts and draft reconciliation | Yes | Yes | Yes | No |
| Finalize event and inventory reconciliation | Yes | No | No | No |
| Export aggregate reports | Yes | No | Yes | Yes |

Roles may be combined only through explicit administrator assignment. One authorized administrator may perform several tasks in a small pantry. Hold release requires a reason and audit entry; confirmed unsafe, recalled or discarded stock cannot be restored by an ordinary hold release. Invitations are scoped to an organization, expire, are single-use, and can be revoked. Public sign-up must not permit joining an arbitrary organization.

### 3.3 End-to-end workflow

1. Administrator creates an organization, time zone, categories, stock units and versioned eligibility/package policies.
2. Operator imports or manually receives inventory as lots; missing safety information leaves a lot on hold. Operator records any adjustments or dispositions.
3. Planner creates an event and enters confirmed counts by household cohort (e.g., small/large) or requests a forecast where appropriate.
4. System validates data, computes usable stock for the event and identifies shortages under expected and higher-demand scenarios.
5. Planner runs optimizer and sees recommended packages, lot picks, approved substitutions, remaining shortages and assumptions.
6. Administrator reviews and approves a current, eligible plan, atomically reserving inventory. A changed plan requires revalidation and approval.
7. Staff use the approved pick list, record actual distributions and discrepancies, and admin finalizes; the system deducts actual stock and releases unused reservations in a single transaction.
8. Dashboard reports measured output, remaining stock, unresolved issues and forecast error if demand was observed.

Event states: `draft → approved → completed`, or `draft/approved → canceled`; approved plans can be withdrawn to draft only via explicit release of reservations and audit. Completed events cannot be edited in place; authorized correction movements are linked to the event. Plan states: `generated → approved`, `superseded`, `invalidated`, or `canceled`. Event status and plan status must be consistent.

## 4. Functional requirements

Every P0 row is release-blocking. Requirement IDs are stable and should be referenced by tickets, automated tests and release evidence.

| ID | Requirement | Acceptance condition |
|---|---|---|
| ORG-01 | Create organization, IANA time zone, name and units; invite members | Invitation cannot enroll user into another tenant; roles enforced server-side |
| ORG-02 | Versioned category, eligibility and package settings | Existing plans retain historical policy versions; change triggers review |
| INV-01 | Receive stock as individually traceable lots | Positive exact quantity, product, category, unit, received date, eligibility state; durable receipt movement |
| INV-02 | Record dates and storage status | Date type captured separately from date; missing policy-required fields cause hold; no guessed dates |
| INV-03 | Search/filter inventory by category, date, status and available amount | Available = on-hand minus active reservations; held stock distinguished |
| INV-04 | Authorized count correction, damage, discard, hold/release | Reason and actor recorded; negative balances rejected; movements immutable |
| INV-05 | Event-specific availability and FEFO picking | Ineligible, held, expired-by-policy, recalled and reserved stock excluded; stable ordering |
| IMP-01 | CSV template, preview, validation and row errors | Preview is read-only; invalid rows block commit; exact reimport is idempotent |
| IMP-02 | Import historical aggregate demand and inventory receipts | Unknown units/categories require mapping or rejection; no recipient PII |
| EVT-01 | Create event, local start/end time, cohort counts and package templates | Required fields validated; UTC stored and local displayed; no negative counts |
| EVT-02 | Select confirmed, manual-estimate or forecast demand source | Source and as-of time displayed; confirmed demand never overwritten by AI |
| EVT-03 | Calculate event shortages and coverage | Show required/eligible/allocated quantities by requirement group, units and unmet amounts |
| ML-01 | Generate baseline demand forecast with provenance | Chronological historical evaluation; insufficient data yields fallback, not fabricated accuracy |
| ML-02 | Distinguish attendance, served counts and known unmet demand | Served-only data is explicitly labeled and not presented as true demand |
| OPT-01 | Generate feasible aggregate package allocation | All hard constraints checked independently; no negative, fractional discrete items, or excess allocations |
| OPT-02 | Compare at least confirmed/expected and manual high-demand scenarios | Scenarios never reserve stock; display assumptions and solver status |
| OPT-03 | Explain results and shortages | Show cohorts, package fulfillment, eligible substitutions, lot picks and reason codes |
| APP-01 | Approve current plan and reserve exact lots | Atomic transaction; stale revisions and insufficient stock reject with actionable message |
| APP-02 | Withdraw or cancel approved plan | Releases reservations exactly once; records reason and actor |
| REC-01 | Record actual distribution and reconcile | Actual quantities may not exceed reservation without a new approved allocation; unused stock released |
| REC-02 | Handle safety hold after approval | Invalidate affected plan, release its reservations and block fulfillment until reapproved |
| REP-01 | Dashboard and aggregate CSV export | Metrics computed from database; forecasts/actuals/demo data distinctly labeled |
| AUD-01 | Audit log for mutations, approvals and policy changes | Actor, tenant, timestamps, action, object reference and reason; no secrets or recipient PII |

### 4.1 Additional product behaviors

- Every mutation gives a success or failure outcome; no hidden partial commits. Destructive operations require confirmation; historical records are not silently deleted.
- Inventory dashboard separates physical on-hand, reserved, eligible available, on-hold and excluded stock. Do not sum pieces and pounds as a single quantity.
- Show a review queue for unknown eligibility, missing required dates, storage problems or policy conflicts. Escalate to authorized staff, never to an AI safety judgment.
- The package planner must accept zero demand, zero eligible stock, and incomplete demand data without crashing or generating misleading coverage percentages.
- Provide printable/exportable pick lists containing lot identifiers, products, quantities, units and event details, with no household personal data.
- For P1 donation forecasts, show on-hand, confirmed inbound, and predicted inbound as separate series. Even a confirmed expected receipt is not available for reservation until actually received and released.

### 4.2 CSV import contract

UTF-8 CSV, header row, ISO dates (`YYYY-MM-DD`), explicit units, decimal quantities, no personal data. P0 maximum proposed: 5 MB / 10,000 rows per file, whichever is reached first. Validate before commit; offer downloadable error rows with field and reason. Preview identifies creates, duplicates and invalid records. Commit must be atomic for the batch and return a receipt with counts and identifiers. Normalize whitespace but do not fuzzy-merge products or infer units. Reject unknown categories until mapped. Escape spreadsheet formula-leading text on exports.

Inventory template: `external_id,product_name,category,quantity,unit,received_date,date_type,label_date,storage_class,eligibility_status,lot_code`.

Demand history template: `external_id,event_date,event_type,cohort_code,households_confirmed,households_arrived,households_served,households_unserved_known,demand_observation_status`.

Blank unknown counts remain null, not zero. Imported eligibility cannot bypass admin policy review: accept a receipt on hold unless the import maps to a documented, admin-approved eligibility workflow. Stable external IDs are unique per tenant/source. Reusing one with changed content produces a conflict, not an overwrite. Do not store raw upload files longer than necessary; restrict and redact rejected-row diagnostics.

## 5. Forecasting and uncertainty specification

### 5.1 Purpose and output

Predict aggregate household demand for a recurring event series when it is not already confirmed. Output a nonnegative expected count, optional prediction interval with method and nominal coverage, demand source, model version, as-of timestamp, training sample size, error metrics if available, and caveats. Forecasts are advisory, not promises of future attendance.

### 5.2 Demand semantics

Use complete observed arrivals/requests when available; include known unserved requests only if they are not already included in arrivals. Never add served to arrivals. If only served counts exist, model served counts as a lower-bound proxy and label accordingly; do not silently treat them as total demand. Keep confirmed registrations separate because they can differ from attendance. Group by event type and cohort where sufficient data exists; no unsupported pooling across unlike programs. If total and cohort forecasts are both produced, reconcile integer counts to total; do not independently round into inconsistent totals. For P0, favor user-provided cohort breakdowns; absent that, require a single aggregate package template or explicit cohort assumption.

### 5.3 Model selection (proposed initial defaults)

| Usable comparable history | Behavior |
|---|---|
| 0–3 events | Confirmed or manual estimate; no quantitative model interval |
| 4–11 events | Last observation and trailing median (up to 8 comparable events); label low evidence |
| 12+ events | Rolling-origin backtest last observation, trailing median and seasonal naive when comparable seasonal lag is available |
| 30+ events | P1: evaluate simple regression or tree model only if enough data and out-of-sample improvement |

These thresholds are engineering defaults, not statistical guarantees. For weekly data, seasonal naive may require a year of history; use it only when matching events actually exist. Use event-order chronological splits, never random splits. Each test prediction uses only earlier records and features known at its as-of time. Use MAE (households) as primary metric; report signed bias and WAPE only when denominator is nonzero. Retain model/version, cutoff and evaluation count. Select a more complex model only when reproducible rolling-origin results improve on the strongest simple baseline; otherwise keep baseline. No LLM is required for forecasts.

### 5.4 Uncertainty and scenarios

If there are at least 10 comparable out-of-sample residuals, a simple empirical residual interval may be reported with nominal level (e.g., 80%) and observed backtest coverage, labeled approximate and potentially poorly calibrated. Otherwise show 'insufficient history for a calibrated interval' and let staff enter a manual high-demand scenario. Round expected counts to nonnegative integers; bounds must contain the point estimate. Predictions use past information only. Never automatically retrain on unreviewed corrections, held data or future outcomes; an explicit refresh records model and data versions.

**Acceptance fixture:** six comparable historical events of 80, 85, 90, 95, 100 and 105 give trailing median 92.5; apply deterministic half-up rounding to 93. With no confirmed counts and too few residuals, show low evidence and no calibrated interval. If 100 households are confirmed, use 100 regardless of forecast, and show any forecast as a secondary comparison only.

## 6. Allocation optimization specification

### 6.1 Design principle

Use a transparent integer optimization solver (OR-Tools CP-SAT or equivalent), not an LLM. P0 allocates inventory to standardized household package cohorts for one event. It does not decide who deserves food or make decisions about individual households. Staff define package policy, allowed substitutions, minimum coverage and review priorities. A complete package means meeting the organization's configured requirements, not a medical assertion of nutritional adequacy.

### 6.2 Inputs and unit normalization

- Demand `D[c]`: integer households for cohort c; source, event time and policy version recorded.
- Eligible lot quantities `A[l]`: exact integer quantities in the lot's approved canonical unit after active reservations; exclude any hold, recall, unresolved safety issue or event cutoff conflict.
- Package requirements `R[c,g]`: nonnegative canonical-unit quantities per household for requirement group g.
- Eligibility matrix `E[l,g]`: explicit approved category/product-to-group mapping; no inferred substitutions. Each permitted conversion must have a positive exact rational factor; disallow non-exact or unsafe conversions.
- Minimum cohort fulfillment floor `F[c]`, if explicitly approved; otherwise default 0 with equitable coverage objective. Cohorts with zero demand are excluded from fairness ratio calculations.
- Event snapshot: tenant, inventory revisions, policy version, cohort counts, event time, input hash, solver version and parameters.

Store pieces as indivisible integers; represent divisible weights with an organization-approved integer base unit (e.g., grams). Decimal input must convert exactly under the approved resolution; reject ambiguous cases/units. No arbitrary conversions between pounds and pieces. Do not allocate partial sealed units. Use bounded integer coefficients, validate ranges and reduce rational factors to avoid solver overflow.

### 6.3 Decision variables and constraints

Let `x[c]` be the number of complete packages assigned to cohort c. Let `y[l,c,g]` be the quantity taken from lot l for cohort c and requirement group g, expressed in the lot's base units. Let `f[l,g]` be the exact conversion into group units, represented with integer-scaled coefficients.

Hard constraints:

1. `0 ≤ x[c] ≤ D[c]`; all package counts integer.
2. `y[l,c,g] ≥ 0` integer and zero when lot/group mapping is not explicitly approved.
3. `sum(c,g) y[l,c,g] ≤ A[l]` for every lot; a single unit cannot satisfy two requirements.
4. `sum(l) f[l,g] × y[l,c,g] = R[c,g] × x[c]` for every cohort and group. Only configured pack sizes and approved mappings are used. If a policy permits surplus or variable portions, defer that extension or define an explicit bounded rule; P0 uses exact requirements.
5. Respect `x[c] ≥ F[c]` where the organization approved a hard minimum. If impossible, report infeasible and request review rather than silently relaxing the minimum.
6. Exclude safety-blocked lots before solving; check again independently after solving and upon approval/fulfillment.
7. Quantities may not exceed the integer bounds or physical stock. No automatic allocations beyond approved event demand.

### 6.4 Objective and fairness

Use sequential lexicographic optimization, not an opaque weighted score. Default policy (confirm with pilot):

1. Maximize the minimum proportional fulfillment across nonzero cohorts, using a scaled integer `z` in 0–10,000 and constraints `10000*x[c] ≥ z*D[c]`.
2. With the best proven fairness level fixed, maximize total complete packages `sum x[c]`.
3. With fairness and package total fixed, prefer eligible lots with nearer approved distribution cutoffs; use FEFO rank per requirement and minimize normalized rank-weighted picks. Prefer exact configured category mappings to substitutions when otherwise equivalent; use deterministic stable lot ordering as a final tie-break. Avoid cross-unit physical totals by scaling per requirement or using ordinal ranks; document the chosen normalization.

This policy prioritizes equitable coverage over maximum total packages and can trade throughput for fairness. Show both measures and the trade-off. If staff want a different priority, require a versioned, explicitly approved policy change and re-solve. Do not introduce individual-level attributes or sensitive eligibility scoring. A cohort receiving zero packages due to indivisible scarcity must be visible; no default first-come priority by identifier.

### 6.5 Shortages, diagnostics and solver behavior

Unmet households = `D[c] - x[c]`. Required quantity for all demand = `R[c,g] × D[c]`; actual plan coverage = allocated group quantity. Display category-level eligible supply in compatible units, accounting for shared stock/substitutions without double-counting. A per-group supply comparison is a diagnostic, not proof that all groups can simultaneously be satisfied. Explain exact constraints preventing full allocation where possible; distinguish stock shortage from incompatible mapping, hold, pack-size mismatch or fairness floor. Do not invent a causal explanation when solver diagnostics are inconclusive.

Proposed P0 bounds: 2,000 lots, 10 cohorts, 20 requirement groups, 30-second total solve budget; construct only eligible sparse variables, cap validated variable count (e.g., 50,000), and reject oversized inputs with guidance. Return `optimal`, `feasible_not_proven`, `infeasible`, `timeout_no_solution`, `invalid_input`, or `error`. Do not claim optimality for a feasible incumbent. If an earlier objective is not proven, do not assert subsequent lexicographic optimality; return its valid incumbent and status. No plan can be approved without independent constraint validation. Record random seed, solver configuration and input hash; deterministic single-worker mode is preferred for reproducible fixtures.

### 6.6 Worked examples and acceptance fixtures

**Fixture A (no substitutions):** Small cohort 10 households, requires 1 rice pack and 1 protein pack each. Large cohort 5, requires 2 rice and 2 protein each. Eligible stock: 20 rice and 16 protein packs. Maximum equal coverage is 80%: serve 8 small and 4 large, using 16 rice and 16 protein, leaving 4 rice and 3 unmet households. Full-demand protein requirement 20, shortage 4. Two protein lots (6 earlier, 10 later) both used. Four rice units remain; if earlier rice lot holds 12 and later lot 8, use 12 earlier and 4 later. This is the expected default-policy solution.

**Fixture B (shared supply):** Two groups both allow the same five cans; two households each require two cans in each group. Only one complete package is possible (4 cans), not two. Ensure no double-counting.

**Fixture C (safety):** 20 eligible rice packs, 10 protein packs on hold and no other protein. Complete packages = 0, even though raw physical inventory contains protein; identify excluded stock and shortage. Do not release holds to improve fulfillment.

**Fixture D (hard floor):** If policy requires a minimum of five complete packages but eligible stock supports only four, return infeasible with no approvable plan. Staff must change the policy or obtain eligible stock.

**Fixture E (concurrency):** Two events independently propose the same 10 cans. First approval reserves them; second approval fails with conflict and must replan. No negative available stock.

### 6.7 Approval and execution

Before approval, display total and cohort-level coverage, shortages, pick list, excluded stock summary, demand source, snapshot timestamp and policy versions. Admin can approve a valid partial plan only after acknowledging unmet demand. Approval means reservation, not physical distribution. Use an atomic database transaction that locks relevant lots, checks versions and eligibility and inserts reservation rows; concurrent requests must not oversell. Recheck validity when event time or policies change, a lot is held/recalled, or stock is corrected. Invalidating an approved plan releases reservations and alerts staff; fulfillment remains blocked until new approval. Record actual per-lot quantities and aggregate completed packages, validate their consistency with package rules and actual quantities, and permit documented deviations only as separately categorized non-package distributions or approved revised plans. Never claim every household was served solely because stock was reserved.

## 7. Data model and integrity rules

PostgreSQL is the source of truth. IDs are UUIDs; timestamps are UTC `timestamptz`; business dates are local `date`; quantities are exact bounded integers in canonical units. Every tenant-owned table contains `org_id`; child references use composite `(org_id, id)` foreign keys to prevent cross-tenant relationships. Use explicit schema migrations, not ad hoc dashboard edits. The following is a logical schema, not executable DDL.

| Entity | Key fields and relationships |
|---|---|
| organizations | id, name, timezone, status, created_at |
| memberships | org_id, user_id, role, status; unique org/user |
| invitations | org_id, role, token_hash, expires_at, consumed_at, revoked_at |
| categories | id, org_id, code, name, canonical_unit, active |
| products | id, org_id, category_id, name, storage_class, unit_id, active |
| units / conversions | org_id, code, dimension, canonical unit, exact numerator/denominator, resolution, policy version |
| policy_versions | id, org_id, version, effective_at, approved_by, eligibility rules, substitutions, objective policy, status |
| lots | id, org_id, product_id, lot_code, received_at, label_date, date_type, approved_cutoff_at, storage/inspection metadata, eligibility_status, revision |
| inventory_movements | id, org_id, lot_id, type, signed_quantity, occurred_at, actor_id, reason, source_id, idempotency_key |
| package_templates | id, org_id, version, cohort_code, label, active, policy_version_id |
| package_requirements | org_id, template_id, group_code, amount, canonical_unit |
| eligible_mappings | org_id, policy_version_id, product/category id, group_code, conversion numerator/denominator |
| distribution_events | id, org_id, event_type, starts_at, ends_at, status, demand_source, revision, approved_plan_id |
| event_cohorts | org_id, event_id, template_id, confirmed_count, manual_estimate, expected_count, minimum_packages |
| demand_observations | org_id, event_id/cohort, confirmed, arrived, served, known_unserved, observation_status, recorded_at |
| forecast_runs | id, org_id, event_id, as_of, model/version, training cutoffs, samples, point/interval, metrics, input_hash |
| allocation_runs | id, org_id, event_id, scenario, snapshot/revisions, solver/version, objective/status, timestamps, hash, warnings |
| allocation_lines | org_id, run_id, lot_id, cohort_id, requirement_group, quantity_base, mapped_quantity |
| reservations | id, org_id, event_id, run_id, lot_id, quantity_base, state; unique run/lot |
| reconciliations / lines | id, org_id, event_id, approved_run_id, submitted_by, finalized_by, actual package counts, per-lot actual quantity, discrepancy reason |
| import_batches | id, org_id, kind, source, content_hash, status, row counts, actor, created_at |
| import_row_keys | org_id, source, external_id, payload_hash, created_record_id; unique tenant/source/key |
| audit_events | id, org_id, actor_id, action, entity_type, entity_id, request_id, reason, safe change summary, created_at |

### 7.1 Inventory ledger

Inventory movement types: `receive`, `count_adjustment`, `distribution`, `discard`, `correction`. Hold and release change eligibility, not physical quantity. On-hand = sum of signed movements. Active reservations are separate from the physical ledger. For an eligible lot, allocatable = on-hand minus active reservations (never negative). Held stock can remain physically on hand but is not allocatable. If caching balances, update cache and ledger in one transaction and routinely reconcile them. Avoid mutable balance fields as an independent source of truth.

A stock decrease that would undermine reservations must either be rejected or atomically invalidate affected plans and release reservations through an authorized safety/correction workflow; never conceal a physical discrepancy. Always lock affected lots in a consistent order. Idempotency keys are unique per tenant and operation; repeated identical mutation returns original result; different payload with same key returns conflict. Ledger entries are append-only; corrections reference the original. Audit records are not writable by ordinary clients.

### 7.2 Dates and food status

Distinguish `best_by`, `sell_by`, `use_by`, `discard_by`, `none`, `unknown`. The printed date is a label, not automatically an approved distribution cutoff. Maintain states `pending_review`, `eligible`, `hold`, `recalled`, `rejected`; record authorized review and reason. A lot with an organization-approved no-date policy can be eligible without a printed date; a missing required date cannot. An approved cutoff must encompass the planned distribution end and any organization-defined handling buffer. No storage assumptions or food safety extensions are inferred from a label. Store eligibility history in audit records and block use immediately upon hold/recall.

### 7.3 Data lifecycle

Do not create a recipient table in MVP. Store only household cohort counts, not identities, addresses or individual dietary/financial/medical records. Membership emails are staff account data managed by authentication. Treat donor references as optional non-personal business labels. Export organization-owned aggregates; account and organization deletion requests require authorized review, tenant-scoped deletion workflow and documented retention/backups. Proposed policy: raw CSV removed after commit/failed review, temporary files purged within 24 hours; operational/audit retention reviewed with pilot before live use. Backup retention and deletion limitations disclosed before collecting real records.

## 8. API and architecture

### 8.1 System architecture

- **Web app:** Next.js, TypeScript, React, Tailwind, accessible reusable components. Server routes/BFF handle authenticated requests; no privileged secrets in frontend.
- **Database/authentication:** Supabase PostgreSQL and Auth; SQL migrations, RLS, composite tenant foreign keys, transactional database functions for critical mutations.
- **Engineering service:** Python, FastAPI, NumPy/Pandas as needed, OR-Tools CP-SAT, simple forecasting routines and optional scikit-learn. Internal-only compute service receives minimized, validated snapshots; it does not own inventory or hold a general privileged database key.
- **Deployment:** separate development and production projects and secrets; version-pinned dependencies, CI, TLS, managed database backup. Choose actual hosts based on budget, execution timeout and backup support; no provider purchase is preauthorized.
- **Communication:** browser → authenticated app/BFF → tenant-authorized DB operations. BFF → authenticated internal compute service → validated result → DB plan/run. Use timeouts, bounded payloads and request IDs. Never trust tenant IDs supplied by clients without membership verification. Service responses are independently checked before persistence/approval. Do not expose unauthenticated solver endpoints.

Recommended repository: `apps/web/`, `services/engine/`, `supabase/migrations/`, `tests/fixtures/`, `docs/`, `.github/workflows/`. Keep a single independent PantryOpt repository; no WasteOpt dependencies. Document local setup, migration order, seed commands, environment variables (names only), API contract and algorithm decisions. Use synthetic fixtures isolated from real tenants.

### 8.2 API contract (proposed REST interface)

Prefix `/api/v1`. Every tenant route includes `/orgs/{orgId}`; server resolves identity and checks role/membership. List responses paginated, stable sorting; errors use `{code, message, fieldErrors?, requestId}`. Return 401 unauthenticated; 403 forbidden (or 404 for inaccessible resource to prevent enumeration); 409 conflict; 422 validation; 429 limit; 503 temporary unavailable. All write endpoints validate input, use CSRF protection where cookie auth requires it, and use idempotency keys for transactional operations.

| Method / path relative to tenant | Purpose |
|---|---|
| GET/PATCH `/settings` | Organization config and policy visibility; changes versioned |
| GET/POST `/members`, `/invitations` | Membership and invite administration |
| GET/POST `/products`, `/categories`, `/templates` | Reference data and versioned package templates |
| GET/POST `/lots` | List inventory / receive lot |
| POST `/lots/{id}/movements` | Authorized adjustment or disposition |
| POST `/lots/{id}/eligibility` | Hold, review, release or reject subject to role and policy |
| POST `/imports/preview` | Parse, validate and preview; no inventory mutation |
| POST `/imports/{id}/commit` | Atomic import; verify preview/content hash |
| GET/POST `/events` | List/create distribution events |
| GET/PATCH `/events/{id}` | Event detail/edit draft with revision check |
| POST `/events/{id}/forecast` | Create advisory forecast run |
| POST `/events/{id}/scenarios` | Generate one allocation run from validated snapshot |
| GET `/runs/{id}` | Result, status, inputs, warnings, lines |
| POST `/events/{id}/approve` | Approve run, revision and shortage acknowledgement; reserve stock |
| POST `/events/{id}/withdraw` | Return approved event to draft and release reservations |
| POST `/events/{id}/cancel` | Cancel event and release reservations |
| POST `/events/{id}/reconcile` | Submit actuals; admin finalization atomic |
| GET `/reports`, `/exports/{kind}` | Aggregate metrics and safe CSV export |
| GET `/audit` | Admin audit view; paginated |

Top-level authenticated `POST /api/v1/orgs` is invite/pilot-controlled or administrator-provisioned. Internal engine endpoints `POST /internal/forecast` and `POST /internal/allocate` accept validated versioned input snapshots and return structured outputs; no public browser access. Request compute synchronously only within platform limits; if host cannot support 30-second jobs, implement a bounded job record with polling before deployment, not a fake progress indicator. A run may be `pending`, `running`, or terminal. Duplicate submission must not create duplicate reservations. A run that fails or times out is never silently approved.

### 8.3 Example allocation response

```json
{
  "runId": "example-run",
  "status": "optimal",
  "scenario": "confirmed",
  "demandSource": "confirmed",
  "householdsRequested": 15,
  "completePackages": 12,
  "unmetHouseholds": 3,
  "minimumCohortCoverageBps": 8000,
  "cohorts": [
    {"code": "small", "demand": 10, "allocated": 8},
    {"code": "large", "demand": 5, "allocated": 4}
  ],
  "warnings": ["PROTEIN_SHORTAGE"],
  "approved": false,
  "policyVersion": 1
}
```

Production responses additionally include lot picks, compatible units, solver/version, snapshot hash, run timestamps, objective proof/status and diagnostic data. Example IDs and values are synthetic.

## 9. UX and accessibility

### 9.1 Screen inventory and navigation

| Screen | Essential actions and contents |
|---|---|
| Sign-in / invitation | Accept invite, authenticate, recover account, select authorized organization |
| Setup wizard | Organization, time zone, categories, policy acknowledgement, package template; sample data option separate |
| Overview | Upcoming events, current eligible stock, held lots, shortages, latest real results; explicit empty states |
| Inventory | Lot list, filters, receive, correction, hold, eligibility review, import, ledger history |
| Events | Create/open event, status, confirmed or estimated cohorts, package template and readiness |
| Event planner | Demand source, eligible availability, shortage diagnostics, scenario controls, optimization run |
| Plan review | Side-by-side coverage, lot pick list, assumptions, fairness, shortages, approval/cancel/export |
| Reconciliation | Actual per-lot quantities, packages served, discrepancies, finalization confirmation |
| Reports | Actual vs planned, waste and forecast metrics, CSV exports |
| Settings / audit | Members, policies, units, templates, audit records and privacy controls |

### 9.2 Interaction rules

Design desktop-first for staff but make all core operations usable on mobile/tablet. Support keyboard navigation, visible focus, accessible labels, status text in addition to color, semantic tables, and accessible dialogs. Target WCAG 2.2 AA; do not claim compliance without audit. Use a restrained, readable nonprofit-oriented design. Avoid decorative AI chat or fabricated activity feeds. For each data-derived number, display relevant date/event, unit, actual/forecast label and source where needed. Show meaningful empty, loading, error, unauthorized and insufficient-data states. Prevent accidental repeated approval through UI disabling plus server idempotency. For destructive or safety-related changes, require confirmation and reason. On solver timeout, retain input and let user retry or adjust scope; never substitute invented results. Provide plain-language definitions of coverage, reserved inventory and forecast range.

## 10. Security, privacy and food safety

### 10.1 Threat controls (P0)

| Threat | Required control / verification |
|---|---|
| Cross-organization reads/writes | RLS enabled on all tenant tables and storage; role/membership checks; composite FKs; two-tenant adversarial tests |
| Privilege escalation | No client-side role assignment; server-enforced role matrix; invite expiry and revocation; reject direct API bypass |
| Secret exposure | Server-only secrets, least privilege, no service-role key in client or compute service; secret scanning and rotation procedure |
| SQL injection/XSS/CSRF | Parameterized queries, validated schemas, safe rendering, secure session cookies and origin/CSRF controls as appropriate |
| File abuse | Size/type limits, CSV-only parser, no formula execution, safe exports, tenant-scoped storage and cleanup |
| Duplicate/concurrent mutations | Idempotency, unique constraints, transactions, row locks, revision checks and audit |
| Abuse / denial of service | Rate-limit auth, imports and solve calls; compute caps; bounded request time and retry behavior |
| Data leakage via logs | Redact tokens, emails where unnecessary, raw imports and personal records; restrict admin log access |
| Dependency compromise | Lockfiles, automated scans, fix critical/high exploitable issues before release; document exceptions for noncritical issues |
| Data loss | Managed backups or documented encrypted backup procedure, restore test on isolated environment, reconciliation checks |

Use Supabase RLS for defense in depth [6]; do not assume RLS protects service-role calls or privileged SQL functions. Any security-definer function must have a fixed safe search path, explicit grants, and its own tenant and role validation. Test both UI and direct database/API paths. Revoke unused database permissions. Do not create public storage buckets containing operational imports. No unnecessary tracking scripts, advertising or third-party LLM calls. No automated actions using client credentials outside the authorized app.

### 10.2 Food safety boundary

The app is a planning tool and does not certify food safety or replace trained staff. The pilot's authorized food safety lead must approve categories, date semantics, handling cutoffs, storage requirements, recall/hold procedures and eligible substitutions before real allocation. FDA guidance [4,5] informs design, but it is not a substitute for local/state requirements or organization-specific procedures. No generic shelf-life extension or implied USDA/FDA approval. Prepared food, high-risk perishable items and unsupported storage categories stay on hold or out of scope until approved policies and controls are documented. Allergens and dietary restrictions are not inferred; no medical advice or individualized suitability claim. Any substitution requiring ingredient/allergen review is blocked until explicitly approved. Staff handle physical inspection and cold-chain records; the app records relevant outcomes and enforces configured restrictions.

Safety holds and recalls override reservations, forecasts and objective scores. Policy changes and newly discovered hazards invalidate affected plans. Provide an emergency stop/withdraw flow and clear notice that the current pick list is invalid. Staff must recheck the live plan before distribution; a previously exported list is not authority after a hold. Never recommend distributing food beyond an approved cutoff merely to reduce waste.

### 10.3 Live-use prerequisites

Obtain partner authorization, determine data ownership and access, confirm approved food-safety policies and contact, establish retention and backup expectations, and agree on incident reporting. Initial real-data access is restricted to authorized staff and approved aggregates. No claim of legal, food-safety or privacy compliance is made merely because software tests pass. If the founder is a minor, involve a responsible adult for any agreement or account requiring adult authorization.

## 11. Nonfunctional requirements

These are proposed pilot engineering targets; measure and report them on the chosen deployment rather than advertise unsupported guarantees.

| Area | Target / behavior |
|---|---|
| Availability | Pilot service monitoring; transparent outage notice; CSV/manual fallback; no enterprise SLA |
| Standard API | p95 ≤ 1.5 s for ordinary reads and writes excluding imports/solver, in agreed test environment with 5 concurrent staff |
| Compute | ≤ 30 s solver budget for supported sparse input; explicit timeout status; no browser request indefinitely pending |
| Imports | Up to 5 MB/10k rows; parse/validate within 30 s target; bounded memory, atomic commit |
| Data integrity | Exact integer units, nonnegative inventory, no double reservations, validated allocations; invariant tests |
| Scale | Pilot assumption: up to 10 tenants, 2,000 candidate lots/event, 10 cohorts, 20 groups; larger data requires review |
| Recovery | Proposed RPO ≤ 24 h and RTO ≤ 8 h; verify backup support and restore drill before live use, or revise disclosed targets |
| Accessibility | WCAG 2.2 AA target; keyboard walkthrough and automated scan of core screens |
| Observability | Structured request IDs, sanitized errors, run durations and status, alerts for repeated failures |
| Maintainability | Typed API schemas, documented algorithm decisions, reproducible fixtures, migration rollback/forward repair plan |
| Cost | Prefer low-cost managed hosting and conventional CPU workloads; monitor actual spend, obtain approval before paid upgrades |

## 12. Testing and acceptance

### 12.1 Test strategy

- Unit: quantity normalization, eligibility/cutoff logic, forecast selection and metrics, package constraints, policy evaluation, import validation.
- Property/invariant: randomized small instances satisfy every constraint, no inventory over-allocation, no held food, no duplicate reservations; compare selected tiny instances to exhaustive search for objective correctness.
- Integration: database RLS, composite references, atomic receipt/reservation/reconciliation, policy invalidation, duplicate imports, stale data and retry idempotency. Run against isolated PostgreSQL/Supabase environment, not production.
- End-to-end: from invite and setup through receiving inventory, creating event, generating/approving plan, actual reconciliation and export. Verify role denial and realistic mobile/keyboard flow.
- Forecast: rolling-origin evaluation with synthetic and approved anonymized histories; explicit insufficient-data behavior; no leakage or unvalidated accuracy claims.
- Security: cross-tenant access attempts, direct API role bypass, expired invites, malformed CSV, stored XSS, spreadsheet injection, compute abuse, secret scanning and backup/restore.

### 12.2 Release-blocking acceptance matrix

| Test | Linked requirements | Pass criterion |
|---|---|---|
| T01 Tenant and invitation isolation | ORG-01, AUD-01 | Tenant A cannot read/write Tenant B even using known IDs; expired/reused invites fail |
| T02 Policy versioning | ORG-02, INV-05 | Old plans retain version; affected approved plan invalidated on policy change |
| T03 Receipts and units | INV-01, INV-02 | 10 received pieces = 10 on hand; 0/negative/fractional discrete quantities rejected; unknown date on hold |
| T04 Ledger and physical correction | INV-03, INV-04 | Correction audited; insufficient stock never hidden; reservations remain consistent |
| T05 Safe eligibility and FEFO | INV-05, REC-02 | Excluded lot not chosen; earlier approved cutoff preferred when otherwise equivalent; new hold invalidates plan |
| T06 Import and retry | IMP-01, IMP-02 | Preview makes no changes; commit exactly once; changed duplicate conflicts; one invalid row blocks batch |
| T07 Timezone and event validation | EVT-01, EVT-02 | Local times render correctly, invalid dates/cohorts rejected; confirmed count overrides forecast |
| T08 Forecast semantics | ML-01, ML-02 | Fixture median=93; no interval when evidence insufficient; served-only proxy labeled; chronological split |
| T09 Optimization math | OPT-01, OPT-02, OPT-03, EVT-03 | Fixtures A–D pass; fairness and shared-stock logic correct; invalid or infeasible scenarios not approvable |
| T10 Concurrency and stale approval | APP-01 | Fixture E passes; simultaneous approval cannot oversell; stale inventory revision rejects |
| T11 Cancel and actual reconciliation | APP-02, REC-01 | Reserve 10, distribute 8, release 2; on-hand decreases by 8 only; retry changes nothing |
| T12 Safety after approval | REC-02 | Hold on reserved lot invalidates plan and prevents stale pick list fulfillment |
| T13 Reports and audit | REP-01, AUD-01 | Metrics reproduce from ledger/actuals; incompatible units never combined; export escaped; audit captures actors |
| T14 Reliability and access | All P0 | Full E2E passes with keyboard/mobile, no critical/high exploitable security issue, restore verified or live-use blocked |

Use actual fixture results in the release checklist. A test described here is not a test already executed. Require lint/type checks, Python tests, database integration suite and browser tests in CI. Target ≥ 90% branch coverage of safety, ledger and allocation validation modules; coverage is not a substitute for adversarial and invariant tests. Record test command, commit SHA, date, environment, result and known failures. Independent review of authorization and optimization correctness is strongly preferred; a second AI review is useful but not equivalent to professional or real-user validation.

## 13. Development plan and release gates

**Deadline: December 31, 2026.** Build PantryOpt first. This schedule assumes substantial focused AI-assisted development; actual availability and engineering progress are unknown. Reduce P1 scope first; if necessary release a narrower explicitly labeled demo rather than exposing an unsafe live pilot. Development-complete means all P0 gates pass, not simply that a website loads.

| Dates | Work package | Exit gate |
|---|---|---|
| Dec 13–14 | Freeze MVP, repository, architecture decisions, fixture definitions, pilot outreach preparation | PRD committed; design decisions logged; synthetic data only |
| Dec 15–17 | Auth, memberships, RLS, schema migrations, tenant setup, reference data | Cross-tenant tests green before inventory features |
| Dec 18–20 | Ledger, inventory eligibility/holds, CSV preview+commit, inventory UX | Receipts, unit validation, safe holds and import retries pass |
| Dec 21–23 | Events, cohorts, templates, demand input, baseline forecasts and shortages | Confirmed-demand workflow and forecast fixtures pass |
| Dec 24–26 | Solver, fairness, FEFO, run metadata, result validation and planner UI | Fixtures A–D and randomized constraint tests pass |
| Dec 27–28 | Approval/reservation, cancellation, invalidation, reconciliation, reporting | Fixture E and full ledger E2E pass |
| Dec 29–30 | Security review, accessibility, load checks, hosting, backup/restore, documentation | All P0 acceptance tests and deployment smoke checks pass |
| Dec 31 | Final independent review, version tag, demo and pilot release decision | Written release evidence; no real-data operation until partner authorization |

### 13.1 Release gates

1. **G0 — Development baseline:** scope, schema, data contracts and fixtures approved by founder; repository initialized.
2. **G1 — Data foundation:** auth, tenant isolation, ledger and import tests pass.
3. **G2 — Planning:** verified deterministic forecast fallback, allocation constraints and explicit shortage behavior.
4. **G3 — Execution:** approval, holds, reservation, cancellation and reconciliation transaction tests pass.
5. **G4 — Pilot-ready software:** hosted application, synthetic demo, no critical known exploitable vulnerabilities, documented monitoring, backup/restore evidence, all P0 tests pass.
6. **G5 — Authorized pilot:** partner approves scope, data sharing and food safety policy; baseline available; staff trained; shadow-mode review accepted. G5 can occur in January and is not implied by G4.

**Definition of done per ticket:** implemented, reviewed, documented, tested, authorization validated, no fake UI data, acceptance evidence attached, and no regression in related requirements. Do not mark features complete based on an agent's assertion alone.

## 14. Pilot, distribution and impact measurement

### 14.1 Pilot design

- Recruit one organization willing to share aggregate data and test package planning. Meals by Grace is a candidate, not a partner. Begin discovery in December; target January pilot subject to permission.
- Obtain baseline event records, inventory movements, package rules, known shortages, and estimated planning time. Prefer 4–8 comparable prior events where available; note missing data and seasonal changes.
- Run in **shadow mode** for at least 2–4 events: compare recommendations to staff's actual plan without relying on PantryOpt for food decisions. Record reasons for disagreements, constraints omitted, forecast errors and workload.
- Only after authorized review, run a small controlled operational pilot. Staff retain final authority and manual fallback. Record intervention dates, exceptions and actual stock/distribution. Never withhold assistance for experimental control groups.
- Compare with matched prior events or contemporaneous comparable workflows when feasible; account for demand, donations, event mix and seasonal variation. Label observational results, not causal proof. Do not publicize partner names or results without approval.

### 14.2 Metric definitions

| Metric | Definition / caution |
|---|---|
| Package fulfillment | Complete packages actually distributed / confirmed or observed required packages; denominator source labeled; zero denominator = N/A |
| Unmet demand | Known households requesting assistance but not served, or unmet complete-package requirements; distinguish from forecast shortages |
| Avoidable waste | Partner-classified avoidable discarded quantity by comparable product/unit; separate unavoidable, safety and unknown reasons |
| Waste rate | Avoidable discarded quantity / appropriate same-unit inventory throughput, denominator and reporting period defined in pilot |
| Eligible inventory utilization | Eligible quantity distributed / eligible available within comparable category/unit and period; avoid double-counting transfers |
| Planning time | Staff minutes from defined planning start to approved plan; include data-entry overhead |
| Forecast accuracy | MAE and bias over comparable out-of-sample events; WAPE only when nonzero denominator; no accuracy if true demand absent |
| Fairness | Minimum cohort fulfillment ratio and disparities across configured cohorts; no sensitive demographic scoring |
| Adoption | Number of authorized active organizations and completed planning events; not sign-ups alone |
| Safety / integrity | Invalid plans approved = 0; unauthorized access = 0 known events; track holds, corrections and incidents |

Targets after baseline (hypotheses, not release conditions): 1–2 pilots, 15–25% reduction in avoidable waste where measured, 25% planning time reduction where relevant, forecast no worse than strongest simple baseline, and expansion to 10 organizations if repeatable value is demonstrated. Report absolute numbers alongside percentages and sample sizes. If data shows no improvement, publish the limitation and revise or stop the feature rather than invent impact.

### 14.3 Distribution strategy and operating model

Free for initial nonprofit pilots. Direct outreach to directors, request introductions through existing food bank networks, demonstrate on synthetic data, and offer a low-effort spreadsheet import workflow. Build a public product overview only after functionality exists; no partner logo, testimonials or usage figures without consent. Offer training, a printable quick-start guide, support contact and a manual fallback. Track time to first import, first successful plan and first repeated use. Expand beyond the first organization only after the workflow is stable and useful. Grants or sponsorships may later offset hosting, but there is no assumed funding, nonprofit legal status or commitment to a paid plan.

## 15. Risks, decisions and change control

| Risk | Severity | Mitigation / decision trigger |
|---|---|---|
| Pilot already has exact household counts | Medium | Use confirmed counts; prioritize shortages/allocation; don't force AI forecast |
| No usable inventory history | High | Begin with current counts and templates; simple forecasting fallback; no fabricated accuracy |
| Staff do not use standardized packages | High | Validate during discovery; offer inventory/shortage planning; defer individualized/client-choice optimizer |
| Existing tools already solve the same problem | High | Compare real workflows and exports; narrow or stop if no added value |
| Extra data entry outweighs savings | High | Import-first design; include staff time in pilot measurement |
| Food safety error / stale plan | Critical | Approved policies, holds, transactional invalidation, human review, no autonomous safety decisions |
| Unfair allocation or over-optimization | High | Transparent cohort-level objectives, hard constraints, approval and explicit trade-offs |
| Cross-tenant data leak | Critical | RLS, least privilege, adversarial tests, incident response and release blocker |
| Schedule slippage | High | P0 only; postpone P1; demo-only if live readiness fails; don't waive safety |
| Unreliable hosted compute / costs | Medium | Bounded solves, synthetic load tests, choose affordable host, manual fallback |
| Insufficient partner support or permissions | High | No real data until approved; pursue another organization; maintain synthetic demo |

### 15.1 Decision register

| ID | Decision | Status |
|---|---|---|
| D01 | Independent PantryOpt, no WasteOpt integration | Confirmed by founder |
| D02 | December 31, 2026 development deadline; PantryOpt first | Confirmed by founder |
| D03 | Aggregate cohort planning; no recipient records | Proposed engineering safeguard |
| D04 | Inventory ledger + transactional reservations | Proposed engineering baseline |
| D05 | Fairness-first lexicographic solver | Proposed; validate with pilot |
| D06 | Baseline forecasts with explicit confirmed-demand override | Proposed engineering baseline |
| D07 | Single location and standardized package model for P0 | Proposed scope limit |
| D08 | Invite-only controlled pilot, free initial access | Proposed operating model |
| D09 | Real-world pilot gate separate from development deadline | Proposed release safeguard |

Any new feature needs a documented problem, priority, acceptance test, data/safety impact and founder approval if it changes scope. Maintain `docs/DECISIONS.md` or ADRs. No silent changes to safety rules, solver objective, required data or release gates. Record open questions: actual pilot workflows and data, eligibility authority, package policy/fairness priorities, support commitments, host budget, and whether existing software exports are usable. Do not block synthetic prototype work on these questions; block real operational use where unresolved.

## 16. References and implementation handoff

The following public sources were checked December 13, 2026. They establish context and technical guidance, not customer validation or a guarantee of product effectiveness.

1. Meals by Grace, volunteer information and scheduled service programs: https://mealsbygrace.org/Volunteer.aspx
2. Georgia Mountain Food Bank, Forsyth County partner directory and delivery referral description: https://www.gamountainfoodbank.org/how-we-feed/feeding-partners/find-an-agency-near-you/forsyth-county/
3. PantrySoft, donations and inventory functionality: https://pantrysoft.com/feature/donations-and-inventory/
4. U.S. FDA, Key Steps for Donating Food – For Retail Food Establishments: https://www.fda.gov/food/retail-food-industryregulatory-assistance-training/key-steps-donating-food-retail-food-establishments
5. U.S. FDA, Surplus, Salvaged, and Donated Foods: https://www.fda.gov/food/buy-store-serve-safe-food/surplus-salvaged-and-donated-foods
6. Supabase, Authorization via Row Level Security: https://supabase.com/features/row-level-security

Additional implementation references to consult during development (not evidence of validation): OR-Tools CP-SAT https://developers.google.com/optimization/cp/cp_solver ; Supabase RLS documentation https://supabase.com/docs/guides/database/postgres/row-level-security ; W3C WCAG 2.2 https://www.w3.org/TR/WCAG22/ .

### 16.1 First development tasks

1. Save this document as `docs/PRD.md` in a new PantryOpt repository. Create a requirements-to-test tracker using the IDs in Section 4 and Section 12.
2. Create architecture decision records for stack, role authorization, inventory units/ledger, optimizer objective and hosting. Record unresolved pilot assumptions separately.
3. Implement synthetic fixtures A–E and two-tenant security fixtures before building the dashboard. No real beneficiary records or external integrations.
4. Implement schema, RLS and atomic ledger operations first. Review migrations and verify direct database access boundaries.
5. Implement optimizer and forecast as independently testable Python modules; verify fixtures, then connect web workflows. Prefer vertical slices over a large untested UI.
6. Maintain a release evidence file with commit IDs, test output, unresolved defects, and verified deployment status. A developer agent must not claim completion without evidence.

**Coding-agent instruction:** Treat this PRD as the initial requirements baseline. Start with G0 and G1; inspect the repository before changes. Produce a short technical implementation plan and ticket sequence. Use synthetic data only. Do not contact organizations, purchase services, deploy to production, change external accounts, expose secrets, or expand scope without explicit authorization. Do not remove tests or weaken security to obtain passing builds. Report any contradictions or blockers with proposed resolution; preserve the December 31 MVP deadline through scope discipline, not reduced safety.

---

**End of PRD.** Version 1.0 is an implementation proposal based on founder decisions and publicly verified context. Customer needs, policy settings, capacity targets and impact remain subject to pilot discovery and testing.
