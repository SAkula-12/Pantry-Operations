-- Migration 0001: Tenancy, RBAC, Single-Use Invitations, and Append-Only Audit Log
-- Linked Requirements: ORG-01, AUD-01
-- Linked Acceptance Test: T01 (ADV-01 through ADV-09)
-- Guardrails:
--   * No recipient/beneficiary PII tables.
--   * Composite (org_id, id) unique keys & foreign keys on all tenant-owned tables.
--   * RLS + FORCE ROW LEVEL SECURITY on all tenant-owned tables.
--   * audit_events strictly append-only (REVOKE UPDATE/DELETE + trigger guard).
--   * All SECURITY DEFINER functions set fixed search_path = pg_catalog, public and
--     explicitly validate auth.uid(), org_id membership, and role inside body.

BEGIN;

-- 1. Domain Enums
CREATE TYPE public.app_role AS ENUM ('admin', 'operator', 'planner', 'viewer');
CREATE TYPE public.org_status AS ENUM ('active', 'suspended', 'archived');
CREATE TYPE public.membership_status AS ENUM ('active', 'suspended', 'removed');

-- 2. Organizations (Tenant Root)
CREATE TABLE public.organizations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
    timezone text NOT NULL CHECK (char_length(btrim(timezone)) BETWEEN 1 AND 64),
    status public.org_status NOT NULL DEFAULT 'active',
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Memberships (Tenant-Scoped User Roles)
CREATE TABLE public.memberships (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    user_id uuid NOT NULL,
    role public.app_role NOT NULL,
    status public.membership_status NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_memberships_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_memberships_org_id_user_id UNIQUE (org_id, user_id)
);

CREATE INDEX idx_memberships_user_id ON public.memberships (user_id);

-- 4. Invitations (Org-Scoped, Single-Use, Expiring, Revocable, Server-Hashed)
CREATE TABLE public.invitations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    role public.app_role NOT NULL,
    token_hash text NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
    created_by uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    consumed_by uuid,
    revoked_at timestamptz,
    revoked_by uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_invitations_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_invitations_creator_member
        FOREIGN KEY (org_id, created_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT,
    CONSTRAINT chk_invitations_not_both_consumed_and_revoked
        CHECK (NOT (consumed_at IS NOT NULL AND revoked_at IS NOT NULL))
);

CREATE INDEX idx_invitations_org_id ON public.invitations (org_id);

-- 5. Audit Events (Strictly Append-Only)
CREATE TABLE public.audit_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    actor_id uuid NOT NULL,
    action text NOT NULL CHECK (char_length(btrim(action)) > 0),
    entity_type text NOT NULL CHECK (char_length(btrim(entity_type)) > 0),
    entity_id uuid,
    request_id text,
    reason text,
    changes_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_audit_events_org_id_id UNIQUE (org_id, id)
);

CREATE INDEX idx_audit_events_org_created ON public.audit_events (org_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is strictly append-only; % is prohibited', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER trg_audit_events_append_only
    BEFORE UPDATE OR DELETE ON public.audit_events
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_audit_mutation();

-- 6. RLS Enablement & Privilege Hardening
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events FORCE ROW LEVEL SECURITY;

-- Least-privilege table grants: clients read through RLS; writes go through SECURITY DEFINER RPCs
REVOKE ALL ON public.organizations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.memberships FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.invitations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.audit_events FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.organizations TO authenticated;
GRANT SELECT ON public.memberships TO authenticated;
GRANT SELECT ON public.invitations TO authenticated;
GRANT SELECT ON public.audit_events TO authenticated;

-- 7. SECURITY DEFINER Membership & Role Helpers
CREATE OR REPLACE FUNCTION public.is_org_member(p_org_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_exists boolean;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL OR p_org_id IS NULL THEN
        RETURN false;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.memberships m
        JOIN public.organizations o ON o.id = m.org_id
        WHERE m.org_id = p_org_id
          AND m.user_id = v_uid
          AND m.status = 'active'
          AND o.status = 'active'
    ) INTO v_exists;

    RETURN COALESCE(v_exists, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.auth_org_role(p_org_id uuid)
RETURNS public.app_role
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL OR p_org_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT m.role
    INTO v_role
    FROM public.memberships m
    JOIN public.organizations o ON o.id = m.org_id
    WHERE m.org_id = p_org_id
      AND m.user_id = v_uid
      AND m.status = 'active'
      AND o.status = 'active';

    RETURN v_role;
END;
$$;

REVOKE ALL ON FUNCTION public.is_org_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.auth_org_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auth_org_role(uuid) TO authenticated;

-- 8. Row Level Security Policies
CREATE POLICY organizations_select_member
    ON public.organizations
    FOR SELECT
    TO authenticated
    USING (public.is_org_member(id));

CREATE POLICY memberships_select_member
    ON public.memberships
    FOR SELECT
    TO authenticated
    USING (public.is_org_member(org_id));

CREATE POLICY invitations_select_admin
    ON public.invitations
    FOR SELECT
    TO authenticated
    USING (public.auth_org_role(org_id) = 'admin'::public.app_role);

CREATE POLICY audit_events_select_admin
    ON public.audit_events
    FOR SELECT
    TO authenticated
    USING (public.auth_org_role(org_id) = 'admin'::public.app_role);

-- 9. SECURITY DEFINER Transactional RPCs
CREATE OR REPLACE FUNCTION public.create_organization(
    p_name text,
    p_timezone text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_org_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_name IS NULL OR char_length(btrim(p_name)) < 2 THEN
        RAISE EXCEPTION 'invalid organization name' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_timezone IS NULL OR char_length(btrim(p_timezone)) < 1 THEN
        RAISE EXCEPTION 'invalid timezone' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    INSERT INTO public.organizations (name, timezone, created_by)
    VALUES (btrim(p_name), btrim(p_timezone), v_uid)
    RETURNING id INTO v_org_id;

    INSERT INTO public.memberships (org_id, user_id, role, status)
    VALUES (v_org_id, v_uid, 'admin'::public.app_role, 'active'::public.membership_status);

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        v_org_id,
        v_uid,
        'organization.created',
        'organization',
        v_org_id,
        jsonb_build_object('name', btrim(p_name), 'timezone', btrim(p_timezone))
    );

    RETURN v_org_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_invitation(
    p_org_id uuid,
    p_role public.app_role,
    p_token text,
    p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_actor_role public.app_role;
    v_token_hash text;
    v_inv_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_org_id IS NULL THEN
        RAISE EXCEPTION 'org_id is required' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT m.role INTO v_actor_role
    FROM public.memberships m
    JOIN public.organizations o ON o.id = m.org_id
    WHERE m.org_id = p_org_id
      AND m.user_id = v_uid
      AND m.status = 'active'
      AND o.status = 'active';

    IF v_actor_role IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required in organization'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_token IS NULL OR char_length(btrim(p_token)) < 16 THEN
        RAISE EXCEPTION 'invitation token must be at least 16 characters'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_expires_at IS NULL OR p_expires_at <= now() THEN
        RAISE EXCEPTION 'invitation expires_at must be in the future'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    v_token_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(p_token, 'UTF8')), 'hex');

    INSERT INTO public.invitations (org_id, role, token_hash, created_by, expires_at)
    VALUES (p_org_id, p_role, v_token_hash, v_uid, p_expires_at)
    RETURNING id INTO v_inv_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id,
        v_uid,
        'invitation.created',
        'invitation',
        v_inv_id,
        jsonb_build_object('role', p_role, 'expires_at', p_expires_at)
    );

    RETURN v_inv_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_invitation(
    p_token text,
    p_expected_org_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_token_hash text;
    v_inv public.invitations%ROWTYPE;
    v_existing_status public.membership_status;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_token IS NULL OR char_length(btrim(p_token)) = 0 THEN
        RAISE EXCEPTION 'invitation token is required' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    v_token_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(p_token, 'UTF8')), 'hex');

    SELECT *
    INTO v_inv
    FROM public.invitations
    WHERE token_hash = v_token_hash
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'invitation not found' USING ERRCODE = 'no_data_found';
    END IF;

    IF p_expected_org_id IS NOT NULL AND v_inv.org_id <> p_expected_org_id THEN
        RAISE EXCEPTION 'invitation tenant mismatch' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_inv.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'invitation revoked' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_inv.consumed_at IS NOT NULL THEN
        RAISE EXCEPTION 'invitation already consumed' USING ERRCODE = 'unique_violation';
    END IF;

    IF v_inv.expires_at <= now() THEN
        RAISE EXCEPTION 'invitation expired' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT status INTO v_existing_status
    FROM public.memberships
    WHERE org_id = v_inv.org_id AND user_id = v_uid;

    IF FOUND AND v_existing_status = 'active' THEN
        RAISE EXCEPTION 'user is already an active member of organization'
            USING ERRCODE = 'unique_violation';
    END IF;

    IF FOUND THEN
        UPDATE public.memberships
        SET role = v_inv.role,
            status = 'active'::public.membership_status,
            updated_at = now()
        WHERE org_id = v_inv.org_id AND user_id = v_uid;
    ELSE
        INSERT INTO public.memberships (org_id, user_id, role, status)
        VALUES (v_inv.org_id, v_uid, v_inv.role, 'active'::public.membership_status);
    END IF;

    UPDATE public.invitations
    SET consumed_at = now(),
        consumed_by = v_uid
    WHERE id = v_inv.id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        v_inv.org_id,
        v_uid,
        'invitation.accepted',
        'invitation',
        v_inv.id,
        jsonb_build_object('role', v_inv.role)
    );

    RETURN v_inv.org_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_invitation(
    p_org_id uuid,
    p_invitation_id uuid,
    p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_actor_role public.app_role;
    v_inv public.invitations%ROWTYPE;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_org_id IS NULL OR p_invitation_id IS NULL THEN
        RAISE EXCEPTION 'org_id and invitation_id are required'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT m.role INTO v_actor_role
    FROM public.memberships m
    JOIN public.organizations o ON o.id = m.org_id
    WHERE m.org_id = p_org_id
      AND m.user_id = v_uid
      AND m.status = 'active'
      AND o.status = 'active';

    IF v_actor_role IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required in organization'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_inv
    FROM public.invitations
    WHERE org_id = p_org_id AND id = p_invitation_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'invitation not found in organization' USING ERRCODE = 'no_data_found';
    END IF;

    IF v_inv.consumed_at IS NOT NULL THEN
        RAISE EXCEPTION 'cannot revoke already consumed invitation'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF v_inv.revoked_at IS NULL THEN
        UPDATE public.invitations
        SET revoked_at = now(),
            revoked_by = v_uid
        WHERE org_id = p_org_id AND id = p_invitation_id;

        INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason)
        VALUES (
            p_org_id,
            v_uid,
            'invitation.revoked',
            'invitation',
            p_invitation_id,
            p_reason
        );
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_organization(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.create_invitation(uuid, public.app_role, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_invitation(uuid, public.app_role, text, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.accept_invitation(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_invitation(text, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_invitation(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_invitation(uuid, uuid, text) TO authenticated;

COMMIT;
