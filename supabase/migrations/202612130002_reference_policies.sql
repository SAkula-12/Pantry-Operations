-- Migration 0002: Reference Data, Integer Units, and Versioned Policies
-- Linked Requirements: ORG-02, INV-02
-- Linked Acceptance Test: T02
-- Guardrails:
--   * Every tenant-owned table has org_id, UNIQUE (org_id, id), composite FKs, RLS + FORCE RLS.
--   * Exact integer units & rational factor_num / factor_den > 0 (ADR-003).
--   * Policy versions are immutable once published; publishing a new version supersedes prior active version.

BEGIN;

CREATE TYPE public.unit_dimension AS ENUM ('discrete', 'weight', 'volume');
CREATE TYPE public.policy_status AS ENUM ('draft', 'active', 'superseded');

-- 1. Policy Versions (immutable once active/superseded)
CREATE TABLE public.policy_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    version integer NOT NULL CHECK (version >= 1),
    effective_at timestamptz NOT NULL DEFAULT now(),
    approved_by uuid NOT NULL,
    eligibility_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
    substitutions jsonb NOT NULL DEFAULT '{}'::jsonb,
    objective_policy text NOT NULL DEFAULT 'fairness_first_lexicographic',
    handling_buffer_hours integer NOT NULL DEFAULT 0 CHECK (handling_buffer_hours >= 0),
    require_label_date boolean NOT NULL DEFAULT true,
    status public.policy_status NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_policy_versions_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_policy_versions_org_version UNIQUE (org_id, version),
    CONSTRAINT fk_policy_versions_approver
        FOREIGN KEY (org_id, approved_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT
);

-- 2. Units & Exact Rational Conversions
CREATE TABLE public.units (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    code text NOT NULL CHECK (char_length(btrim(code)) BETWEEN 1 AND 32),
    dimension public.unit_dimension NOT NULL,
    canonical_unit text NOT NULL CHECK (char_length(btrim(canonical_unit)) BETWEEN 1 AND 32),
    factor_num bigint NOT NULL CHECK (factor_num > 0),
    factor_den bigint NOT NULL CHECK (factor_den > 0),
    resolution integer NOT NULL DEFAULT 1 CHECK (resolution >= 1),
    policy_version_id uuid NOT NULL,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_units_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_units_org_code UNIQUE (org_id, code),
    CONSTRAINT fk_units_policy_version
        FOREIGN KEY (org_id, policy_version_id) REFERENCES public.policy_versions(org_id, id) ON DELETE RESTRICT
);

-- 3. Categories
CREATE TABLE public.categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    code text NOT NULL CHECK (char_length(btrim(code)) BETWEEN 1 AND 64),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    canonical_unit text NOT NULL CHECK (char_length(btrim(canonical_unit)) BETWEEN 1 AND 32),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_categories_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_categories_org_code UNIQUE (org_id, code)
);

-- 4. Products
CREATE TABLE public.products (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    category_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    code text NOT NULL CHECK (char_length(btrim(code)) BETWEEN 1 AND 64),
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
    storage_class text NOT NULL DEFAULT 'ambient' CHECK (storage_class IN ('ambient', 'refrigerated', 'frozen')),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_products_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_products_org_code UNIQUE (org_id, code),
    CONSTRAINT fk_products_category
        FOREIGN KEY (org_id, category_id) REFERENCES public.categories(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_products_unit
        FOREIGN KEY (org_id, unit_id) REFERENCES public.units(org_id, id) ON DELETE RESTRICT
);

-- 5. Package Templates & Requirements
CREATE TABLE public.package_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    policy_version_id uuid NOT NULL,
    version integer NOT NULL CHECK (version >= 1),
    cohort_code text NOT NULL CHECK (char_length(btrim(cohort_code)) BETWEEN 1 AND 64),
    label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_package_templates_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_package_templates_policy_cohort UNIQUE (org_id, policy_version_id, cohort_code),
    CONSTRAINT fk_package_templates_policy
        FOREIGN KEY (org_id, policy_version_id) REFERENCES public.policy_versions(org_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.package_requirements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    template_id uuid NOT NULL,
    group_code text NOT NULL CHECK (char_length(btrim(group_code)) BETWEEN 1 AND 64),
    amount bigint NOT NULL CHECK (amount >= 0),
    canonical_unit text NOT NULL CHECK (char_length(btrim(canonical_unit)) BETWEEN 1 AND 32),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_package_requirements_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_package_requirements_template_group UNIQUE (org_id, template_id, group_code),
    CONSTRAINT fk_package_requirements_template
        FOREIGN KEY (org_id, template_id) REFERENCES public.package_templates(org_id, id) ON DELETE RESTRICT
);

-- 6. Eligible Mappings (Category or Product -> Requirement Group)
CREATE TABLE public.eligible_mappings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    policy_version_id uuid NOT NULL,
    category_id uuid NOT NULL,
    product_id uuid,
    group_code text NOT NULL CHECK (char_length(btrim(group_code)) BETWEEN 1 AND 64),
    factor_num bigint NOT NULL DEFAULT 1 CHECK (factor_num > 0),
    factor_den bigint NOT NULL DEFAULT 1 CHECK (factor_den > 0),
    is_substitution boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_eligible_mappings_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_eligible_mappings_policy
        FOREIGN KEY (org_id, policy_version_id) REFERENCES public.policy_versions(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_eligible_mappings_category
        FOREIGN KEY (org_id, category_id) REFERENCES public.categories(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_eligible_mappings_product
        FOREIGN KEY (org_id, product_id) REFERENCES public.products(org_id, id) ON DELETE RESTRICT
);

-- 7. RLS + Least-Privilege Grants
ALTER TABLE public.policy_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.units FORCE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories FORCE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products FORCE ROW LEVEL SECURITY;
ALTER TABLE public.package_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE public.package_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_requirements FORCE ROW LEVEL SECURITY;
ALTER TABLE public.eligible_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eligible_mappings FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.policy_versions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.units FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.categories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.products FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.package_templates FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.package_requirements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.eligible_mappings FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.policy_versions TO authenticated;
GRANT SELECT ON public.units TO authenticated;
GRANT SELECT ON public.categories TO authenticated;
GRANT SELECT ON public.products TO authenticated;
GRANT SELECT ON public.package_templates TO authenticated;
GRANT SELECT ON public.package_requirements TO authenticated;
GRANT SELECT ON public.eligible_mappings TO authenticated;

CREATE POLICY policy_versions_select_member ON public.policy_versions
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY units_select_member ON public.units
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY categories_select_member ON public.categories
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY products_select_member ON public.products
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY package_templates_select_member ON public.package_templates
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY package_requirements_select_member ON public.package_requirements
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY eligible_mappings_select_member ON public.eligible_mappings
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- 8. SECURITY DEFINER Admin RPCs for Reference & Versioned Policies
CREATE OR REPLACE FUNCTION public.publish_policy_version(
    p_org_id uuid,
    p_eligibility_rules jsonb DEFAULT '{}'::jsonb,
    p_substitutions jsonb DEFAULT '{}'::jsonb,
    p_objective_policy text DEFAULT 'fairness_first_lexicographic',
    p_handling_buffer_hours integer DEFAULT 0,
    p_require_label_date boolean DEFAULT true,
    p_reason text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_next_version integer;
    v_policy_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_handling_buffer_hours < 0 THEN
        RAISE EXCEPTION 'handling_buffer_hours must be nonnegative' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    PERFORM 1 FROM public.organizations WHERE id = p_org_id FOR UPDATE;

    SELECT COALESCE(MAX(version), 0) + 1 INTO v_next_version
    FROM public.policy_versions
    WHERE org_id = p_org_id;

    UPDATE public.policy_versions
    SET status = 'superseded'::public.policy_status
    WHERE org_id = p_org_id AND status = 'active'::public.policy_status;

    INSERT INTO public.policy_versions (
        org_id, version, approved_by, eligibility_rules, substitutions,
        objective_policy, handling_buffer_hours, require_label_date, status
    )
    VALUES (
        p_org_id, v_next_version, v_uid, COALESCE(p_eligibility_rules, '{}'::jsonb),
        COALESCE(p_substitutions, '{}'::jsonb), p_objective_policy,
        p_handling_buffer_hours, p_require_label_date, 'active'::public.policy_status
    )
    RETURNING id INTO v_policy_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason, changes_summary)
    VALUES (
        p_org_id, v_uid, 'policy_version.published', 'policy_version', v_policy_id, p_reason,
        jsonb_build_object('version', v_next_version, 'objective_policy', p_objective_policy)
    );

    RETURN v_policy_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_unit(
    p_org_id uuid,
    p_policy_version_id uuid,
    p_code text,
    p_dimension public.unit_dimension,
    p_canonical_unit text,
    p_factor_num bigint DEFAULT 1,
    p_factor_den bigint DEFAULT 1,
    p_resolution integer DEFAULT 1
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_unit_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL OR public.auth_org_role(p_org_id) IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    INSERT INTO public.units (
        org_id, policy_version_id, code, dimension, canonical_unit, factor_num, factor_den, resolution
    )
    VALUES (
        p_org_id, p_policy_version_id, btrim(p_code), p_dimension,
        btrim(p_canonical_unit), p_factor_num, p_factor_den, p_resolution
    )
    RETURNING id INTO v_unit_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id, v_uid, 'unit.created', 'unit', v_unit_id,
        jsonb_build_object('code', btrim(p_code), 'dimension', p_dimension)
    );

    RETURN v_unit_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_category(
    p_org_id uuid,
    p_code text,
    p_name text,
    p_canonical_unit text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_cat_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL OR public.auth_org_role(p_org_id) IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    INSERT INTO public.categories (org_id, code, name, canonical_unit)
    VALUES (p_org_id, btrim(p_code), btrim(p_name), btrim(p_canonical_unit))
    RETURNING id INTO v_cat_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id, v_uid, 'category.created', 'category', v_cat_id,
        jsonb_build_object('code', btrim(p_code), 'canonical_unit', btrim(p_canonical_unit))
    );

    RETURN v_cat_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_product(
    p_org_id uuid,
    p_category_id uuid,
    p_unit_id uuid,
    p_code text,
    p_name text,
    p_storage_class text DEFAULT 'ambient'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_prod_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL OR public.auth_org_role(p_org_id) IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    INSERT INTO public.products (org_id, category_id, unit_id, code, name, storage_class)
    VALUES (p_org_id, p_category_id, p_unit_id, btrim(p_code), btrim(p_name), p_storage_class)
    RETURNING id INTO v_prod_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id, v_uid, 'product.created', 'product', v_prod_id,
        jsonb_build_object('code', btrim(p_code), 'storage_class', p_storage_class)
    );

    RETURN v_prod_id;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_policy_version(uuid, jsonb, jsonb, text, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_policy_version(uuid, jsonb, jsonb, text, integer, boolean, text) TO authenticated;

REVOKE ALL ON FUNCTION public.create_unit(uuid, uuid, text, public.unit_dimension, text, bigint, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_unit(uuid, uuid, text, public.unit_dimension, text, bigint, bigint, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.create_category(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_category(uuid, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.create_product(uuid, uuid, uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_product(uuid, uuid, uuid, text, text, text) TO authenticated;

COMMIT;
