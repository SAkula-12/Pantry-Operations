# PantryOpt — Operations, Deployment & Restore Guide

**Baseline:** [docs/PRD.md](./PRD.md) (v1.0) | [docs/DECISIONS.md](./DECISIONS.md) | [docs/RELEASE_EVIDENCE.md](./RELEASE_EVIDENCE.md)

> **LIVE-USE BOUNDARY (Gate G5):** Passing Gate G4 software checks does **not** authorize live real-data operation. Real operational data remains **blocked** until:
> 1. An authorized partner signs off on scope, data sharing, and food-safety policies (`G5`),
> 2. A full backup/restore drill is executed and verified on the chosen target host, and
> 3. Production deployment and hosting spend are explicitly approved by the founder.

---

## 1. Environment Variables (Names Only)

Never commit `.env`, `.env.local`, or secret values. Separate development and production projects/secrets.

### Web / BFF (`apps/web`)
- `NEXT_PUBLIC_SUPABASE_URL`: Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Supabase public anon key (safe for client auth; BFF passes user JWT to PostgreSQL so RLS + `auth.uid()` enforce tenant isolation)
- `ENGINE_INTERNAL_URL`: Private URL of the internal Python FastAPI compute service (e.g., `http://127.0.0.1:8000`)
- `ENGINE_SHARED_SECRET`: Shared secret sent in `X-Engine-Secret` header from BFF to internal compute engine

> Note: `SUPABASE_SERVICE_ROLE_KEY` is intentionally **not** used in `apps/web` or `services/engine`.

### Internal Compute Engine (`services/engine`)
- `ENGINE_SHARED_SECRET`: Must match the BFF secret; required in hosted deployments
- `ENGINE_LOG_LEVEL`: Logging level (`INFO` recommended; never log raw CSVs or tokens)

---

## 2. Database Migration Order

Apply migrations in strict sequential timestamp order against an isolated Supabase/PostgreSQL 15+ instance:

1. `supabase/migrations/202612130001_tenancy_rbac_audit.sql` — `organizations`, `memberships`, `invitations`, `audit_events` (append-only), RLS, composite `(org_id, id)` FKs, `SECURITY DEFINER` RPCs
2. `supabase/migrations/202612130002_reference_policies.sql` — `policy_versions`, `units`, `categories`, `products`, `package_templates`, `package_requirements`, `eligible_mappings`
3. `supabase/migrations/202612130003_inventory_ledger_holds.sql` — `idempotency_records`, `lots`, `inventory_movements` (append-only), `lot_balances`, FEFO & safety hold RPCs
4. `supabase/migrations/202612130004_csv_imports.sql` — `import_batches`, `import_row_keys`, `demand_observations`, atomic `commit_inventory_import_batch` RPC
5. `supabase/migrations/202612140005_events_allocations_reconciliations.sql` — `distribution_events`, `event_cohorts`, `forecast_runs`, `allocation_runs`, `allocation_lines`, `reservations`, `reconciliations`, `reconciliation_lines`, `lot_availability`, atomic approval/cancel/reconcile & safety-invalidation hooks
6. `supabase/migrations/202612140006_reporting_views_and_audit.sql` — `report_inventory_by_unit`, `report_event_fulfillment`, `get_org_audit_events`

---

## 3. Local Development Setup

### Compute Engine (`services/engine`)
```bash
cd services/engine
python -m pip install -r requirements.txt
pytest -v
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

### Web App & BFF (`apps/web`)
```bash
cd apps/web
npm ci
node --test tests/*.test.ts
npm run typecheck
npm run lint
npm run build
node --test tests/t14_e2e_smoke.mjs
npm run start
```

---

## 4. Backup & Restore Drill Procedure (Required Before G5)

Target recovery objectives (PRD §11, subject to host confirmation): **RPO ≤ 24 hours**, **RTO ≤ 8 hours**.

1. **Snapshot / Backup:** Verify automated encrypted daily backups on the managed PostgreSQL/Supabase host (or take a logical `pg_dump --format=custom --no-owner` snapshot in an isolated test environment).
2. **Isolated Restore:** Restore the backup into a **separate non-production** database instance. Never test restores against production.
3. **Integrity & Ledger Reconciliation Verification:**
   - Run `SELECT COUNT(*) FROM public.organizations;` and compare against expected tenant count.
   - Verify ledger nonnegativity:
     ```sql
     SELECT lot_id, on_hand, reserved, allocatable
     FROM public.lot_availability
     WHERE on_hand < 0 OR reserved < 0 OR (on_hand - reserved) < 0;
     ```
     (Must return **0 rows**.)
   - Verify append-only `audit_events` and `inventory_movements` triggers remain enabled and RLS is forced on all tenant tables.
4. **Record Evidence:** Log the restore date, target environment, duration (RTO), and SQL verification output in [docs/RELEASE_EVIDENCE.md](./RELEASE_EVIDENCE.md).
