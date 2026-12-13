# Supabase Migrations (G1+)

Authoritative PostgreSQL migrations for PantryOpt live in this directory using timestamped sequential filenames (`YYYYMMDDHHMMSS_description.sql`).

## Rules (ADR-002, ADR-003, ADR-004)
- Every tenant-owned table must include `org_id uuid NOT NULL`.
- Parent tables expose `UNIQUE (org_id, id)`; child foreign keys must be composite `(org_id, <parent>_id)`.
- Row Level Security (RLS) must be enabled on every tenant-owned table.
- No recipient/beneficiary PII tables are permitted in MVP.
- Inventory movements are append-only; balances are computed from the ledger and active reservations.

> **Status (G0):** Directory initialized. Migrations will be authored in Gate G1 following G0 review.
