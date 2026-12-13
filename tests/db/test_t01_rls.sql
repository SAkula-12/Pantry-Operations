-- T01: Tenant Isolation, Invitation Security, RBAC & Append-Only Audit Tests
-- Linked Requirements: ORG-01, AUD-01
-- Covers: ADV-01..ADV-09 + audit_events immutability + direct table write denial.
-- Intended to run against PostgreSQL 15+ (Supabase or standalone Postgres with auth.uid() shim).

\set ON_ERROR_STOP on

BEGIN;

-- Create Supabase-compatible roles & auth.uid() shim if running on vanilla PostgreSQL
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;

COMMIT;

-- Apply Migration 0001
\i supabase/migrations/202612130001_tenancy_rbac_audit.sql

-- Execute T01 Adversarial Suite
DO $$
DECLARE
    v_alpha_admin   uuid := '70000000-0000-4000-8000-000000000001';
    v_alpha_op      uuid := '70000000-0000-4000-8000-000000000002';
    v_alpha_planner uuid := '70000000-0000-4000-8000-000000000003';
    v_alpha_viewer  uuid := '70000000-0000-4000-8000-000000000004';
    v_beta_admin    uuid := '70000000-0000-4000-8000-000000000005';
    v_outsider      uuid := '70000000-0000-4000-8000-000000000099';

    v_org_alpha     uuid;
    v_org_beta      uuid;

    v_inv_active_op uuid;
    v_inv_revoked   uuid;
    v_inv_consumed  uuid;
    v_count         integer;
    v_audit_id      uuid;
    v_caught        boolean;
BEGIN
    -- Switch to authenticated role as Alpha Admin to create Org Alpha
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    v_org_alpha := public.create_organization('Synthetic Pantry Alpha', 'America/New_York');

    -- Switch to Beta Admin to create Org Beta
    PERFORM set_config('request.jwt.claim.sub', v_beta_admin::text, true);
    v_org_beta := public.create_organization('Synthetic Pantry Beta', 'America/Chicago');

    -- Alpha Admin creates active operator invite, revoked invite, and consumed invite
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    v_inv_active_op := public.create_invitation(
        v_org_alpha, 'operator'::public.app_role, 'token-alpha-operator-0001', now() + interval '7 days'
    );
    v_inv_revoked := public.create_invitation(
        v_org_alpha, 'viewer'::public.app_role, 'token-alpha-revoked-0002', now() + interval '7 days'
    );
    PERFORM public.revoke_invitation(v_org_alpha, v_inv_revoked, 'Test revocation');

    v_inv_consumed := public.create_invitation(
        v_org_alpha, 'planner'::public.app_role, 'token-alpha-planner-0003', now() + interval '7 days'
    );

    -- Planner accepts valid invite
    PERFORM set_config('request.jwt.claim.sub', v_alpha_planner::text, true);
    PERFORM public.accept_invitation('token-alpha-planner-0003', v_org_alpha);

    -- ADV-01: Alpha admin attempts SELECT of Beta org using known UUID -> 0 rows
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    SELECT count(*) INTO v_count FROM public.organizations WHERE id = v_org_beta;
    IF v_count <> 0 THEN
        RAISE EXCEPTION 'T01 FAIL ADV-01: Alpha admin read Beta org (%)', v_count;
    END IF;

    SELECT count(*) INTO v_count FROM public.memberships WHERE org_id = v_org_beta;
    IF v_count <> 0 THEN
        RAISE EXCEPTION 'T01 FAIL ADV-01: Alpha admin read Beta memberships (%)', v_count;
    END IF;

    -- ADV-03: Outsider attempts to accept Alpha invite claiming org_beta -> rejected
    PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
    v_caught := false;
    BEGIN
        PERFORM public.accept_invitation('token-alpha-operator-0001', v_org_beta);
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL ADV-03: Cross-tenant invite claim was not rejected';
    END IF;

    -- ADV-05: Outsider attempts to reuse consumed planner invite -> rejected
    v_caught := false;
    BEGIN
        PERFORM public.accept_invitation('token-alpha-planner-0003', v_org_alpha);
    EXCEPTION WHEN unique_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL ADV-05: Consumed invite reuse was not rejected';
    END IF;

    -- ADV-06: Outsider attempts to accept revoked invite -> rejected
    v_caught := false;
    BEGIN
        PERFORM public.accept_invitation('token-alpha-revoked-0002', v_org_alpha);
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL ADV-06: Revoked invite was not rejected';
    END IF;

    -- Alpha operator accepts valid active invite
    PERFORM set_config('request.jwt.claim.sub', v_alpha_op::text, true);
    PERFORM public.accept_invitation('token-alpha-operator-0001', v_org_alpha);

    -- Alpha admin creates & viewer accepts viewer invite so all 4 roles exist in Org Alpha
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    PERFORM public.create_invitation(
        v_org_alpha, 'viewer'::public.app_role, 'token-alpha-viewer-0004', now() + interval '7 days'
    );
    PERFORM set_config('request.jwt.claim.sub', v_alpha_viewer::text, true);
    PERFORM public.accept_invitation('token-alpha-viewer-0004', v_org_alpha);

    -- Verify auth_org_role() resolves exact server-side role for ADV-07..ADV-09 actors
    IF public.auth_org_role(v_org_alpha) <> 'viewer'::public.app_role THEN
        RAISE EXCEPTION 'T01 FAIL ADV-09: Expected viewer role';
    END IF;
    PERFORM set_config('request.jwt.claim.sub', v_alpha_planner::text, true);
    IF public.auth_org_role(v_org_alpha) <> 'planner'::public.app_role THEN
        RAISE EXCEPTION 'T01 FAIL ADV-08: Expected planner role';
    END IF;
    PERFORM set_config('request.jwt.claim.sub', v_alpha_op::text, true);
    IF public.auth_org_role(v_org_alpha) <> 'operator'::public.app_role THEN
        RAISE EXCEPTION 'T01 FAIL ADV-07: Expected operator role';
    END IF;

    -- ADV-04: Expired invitation cannot be accepted (seed expired row as table owner, then test accept_invitation as outsider)
    RESET ROLE;
    INSERT INTO public.invitations (org_id, role, token_hash, created_by, expires_at)
    VALUES (
        v_org_alpha,
        'viewer'::public.app_role,
        encode(pg_catalog.sha256(pg_catalog.convert_to('token-alpha-expired-0005', 'UTF8')), 'hex'),
        v_alpha_admin,
        now() - interval '1 hour'
    );
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
    v_caught := false;
    BEGIN
        PERFORM public.accept_invitation('token-alpha-expired-0005', v_org_alpha);
    EXCEPTION WHEN invalid_parameter_value THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL ADV-04: Expired invite was not rejected';
    END IF;

    -- Restore operator context for remaining RBAC checks
    PERFORM set_config('request.jwt.claim.sub', v_alpha_op::text, true);

    -- Non-admin (planner/operator) cannot create invitations or view audit_events
    v_caught := false;
    BEGIN
        PERFORM public.create_invitation(
            v_org_alpha, 'admin'::public.app_role, 'token-escalation-attempt-99', now() + interval '1 day'
        );
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL RBAC: Non-admin created invitation';
    END IF;

    SELECT count(*) INTO v_count FROM public.audit_events WHERE org_id = v_org_alpha;
    IF v_count <> 0 THEN
        RAISE EXCEPTION 'T01 FAIL RBAC: Non-admin read audit_events (%)', v_count;
    END IF;

    -- Direct INSERT into memberships/audit_events by authenticated user must fail
    v_caught := false;
    BEGIN
        INSERT INTO public.memberships (org_id, user_id, role)
        VALUES (v_org_alpha, v_outsider, 'admin'::public.app_role);
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL: Direct INSERT into memberships succeeded';
    END IF;

    -- Reset to superuser/owner briefly to verify trigger blocks UPDATE/DELETE on audit_events
    RESET ROLE;
    SELECT id INTO v_audit_id FROM public.audit_events LIMIT 1;

    v_caught := false;
    BEGIN
        UPDATE public.audit_events SET action = 'tampered' WHERE id = v_audit_id;
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL AUD-01: audit_events UPDATE was not blocked by trigger';
    END IF;

    v_caught := false;
    BEGIN
        DELETE FROM public.audit_events WHERE id = v_audit_id;
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL AUD-01: audit_events DELETE was not blocked by trigger';
    END IF;

    -- ADV-02: Composite FK prevents cross-tenant invitation reference
    v_caught := false;
    BEGIN
        INSERT INTO public.invitations (org_id, role, token_hash, created_by, expires_at)
        VALUES (
            v_org_beta,
            'viewer'::public.app_role,
            repeat('a', 64),
            v_alpha_admin,
            now() + interval '1 day'
        );
    EXCEPTION WHEN foreign_key_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T01 FAIL ADV-02: Composite FK did not block cross-tenant created_by';
    END IF;

    RAISE NOTICE 'T01 PostgreSQL Adversarial Suite PASSED';
END $$;
