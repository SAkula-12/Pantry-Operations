# PantryOpt

Independent nonprofit pantry operations and mathematically constrained package allocation decision-support application.

> **Release Baseline:** See [docs/PRD.md](./docs/PRD.md), [docs/DECISIONS.md](./docs/DECISIONS.md), [docs/TRACEABILITY.md](./docs/TRACEABILITY.md), and [docs/RELEASE_EVIDENCE.md](./docs/RELEASE_EVIDENCE.md).
> **Data Safety Boundary:** Synthetic data only during development (`G0`–`G4`). Never store beneficiary/recipient PII or individual client records.

## Repository Structure

- `apps/web/` — Next.js (TypeScript, Tailwind CSS) authenticated BFF & staff UI
- `services/engine/` — Internal Python FastAPI compute service (OR-Tools CP-SAT & baseline forecasting)
- `supabase/migrations/` — Authoritative PostgreSQL migrations, RLS policies, composite tenant FKs, and atomic RPCs
- `tests/fixtures/` — Deterministic synthetic fixtures (`A`–`E` + `two_tenant_adversarial`)
- `docs/` — PRD, ADRs/decisions, P0 traceability matrix, and release evidence log
- `.github/workflows/` — CI pipeline definitions

## Environment Variables (Names Only)

See `.env.example` for required variable names. Never commit `.env` or privileged keys.

- Web (`apps/web`): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server-only where strictly required), `ENGINE_INTERNAL_URL`, `ENGINE_SHARED_SECRET`
- Engine (`services/engine`): `ENGINE_SHARED_SECRET`, `ENGINE_LOG_LEVEL`

## Local Verification (G0 Baseline)

```bash
# Run deterministic fixture validation (stdlib unittest, works offline)
python -m unittest discover -s services/engine/tests -p "test_*.py" -v
```
