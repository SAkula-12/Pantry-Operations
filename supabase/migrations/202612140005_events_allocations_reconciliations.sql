-- Migration 0005: Distribution Events, Forecast/Allocation Runs, Reservations, Reconciliations & Safety Invalidation
-- Linked Requirements: EVT-01..EVT-03, OPT-01..OPT-03, APP-01, APP-02, REC-01, REC-02, AUD-01
-- Linked Acceptance Tests: T07, T10 (Fixture E + ADV-08), T11, T12
-- Guardrails:
--   * Every tenant-owned table has org_id, UNIQUE (org_id, id), composite (org_id, ...) FKs, FORCE ROW LEVEL SECURITY.
--   * All SECURITY DEFINER RPCs set fixed search_path = pg_catalog, public and validate auth.uid(), org_id, and role.
--   * Lots locked in deterministic lot_id ASC order; no negative available stock; idempotency_records for retries.

BEGIN;

CREATE TYPE public.event_status_enum AS ENUM ('draft', 'approved', 'completed', 'canceled');
CREATE TYPE public.demand_source_enum AS ENUM ('confirmed', 'manual_estimate', 'forecast');
CREATE TYPE public.allocation_run_status_enum AS ENUM ('generated', 'approved', 'superseded', 'invalidated', 'canceled');
CREATE TYPE public.reservation_state_enum AS ENUM ('active', 'released', 'fulfilled');
CREATE TYPE public.reconciliation_status_enum AS ENUM ('draft', 'finalized');

-- 1. Distribution Events
CREATE TABLE public.distribution_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    event_type text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 80),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    policy_version_id uuid NOT NULL,
    status public.event_status_enum NOT NULL DEFAULT 'draft',
    demand_source public.demand_source_enum NOT NULL DEFAULT 'confirmed',
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    approved_run_id uuid,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_distribution_events_org_id_id UNIQUE (org_id, id),
    CONSTRAINT chk_event_time_range CHECK (ends_at > starts_at),
    CONSTRAINT fk_events_policy
        FOREIGN KEY (org_id, policy_version_id) REFERENCES public.policy_versions(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_events_creator
        FOREIGN KEY (org_id, created_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX idx_events_org_starts ON public.distribution_events (org_id, starts_at);

-- 2. Event Cohorts (Aggregate Household Counts Only, Zero PII)
CREATE TABLE public.event_cohorts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    event_id uuid NOT NULL,
    template_id uuid NOT NULL,
    cohort_code text NOT NULL CHECK (char_length(btrim(cohort_code)) BETWEEN 1 AND 64),
    confirmed_count integer CHECK (confirmed_count IS NULL OR confirmed_count >= 0),
    manual_estimate integer CHECK (manual_estimate IS NULL OR manual_estimate >= 0),
    expected_count integer NOT NULL CHECK (expected_count >= 0),
    minimum_packages integer NOT NULL DEFAULT 0 CHECK (minimum_packages >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_event_cohorts_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_event_cohorts_event_code UNIQUE (org_id, event_id, cohort_code),
    CONSTRAINT chk_event_cohorts_min_le_expected CHECK (minimum_packages <= expected_count),
    CONSTRAINT fk_event_cohorts_event
        FOREIGN KEY (org_id, event_id) REFERENCES public.distribution_events(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_event_cohorts_template
        FOREIGN KEY (org_id, template_id) REFERENCES public.package_templates(org_id, id) ON DELETE RESTRICT
);

-- 3. Forecast Runs (Provenance & Metrics)
CREATE TABLE public.forecast_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    event_id uuid NOT NULL,
    cohort_code text NOT NULL CHECK (char_length(btrim(cohort_code)) BETWEEN 1 AND 64),
    as_of timestamptz NOT NULL,
    model_version text NOT NULL,
    model_selected text NOT NULL,
    training_sample_size integer NOT NULL CHECK (training_sample_size >= 0),
    point_estimate integer NOT NULL CHECK (point_estimate >= 0),
    interval_lower integer CHECK (interval_lower IS NULL OR interval_lower >= 0),
    interval_upper integer CHECK (interval_upper IS NULL OR interval_upper >= 0),
    metrics_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    input_hash text NOT NULL CHECK (char_length(input_hash) = 64),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_forecast_runs_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_forecast_runs_event
        FOREIGN KEY (org_id, event_id) REFERENCES public.distribution_events(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_forecast_runs_creator
        FOREIGN KEY (org_id, created_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT
);

-- 4. Allocation Runs & Lines
CREATE TABLE public.allocation_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    event_id uuid NOT NULL,
    policy_version_id uuid NOT NULL,
    scenario text NOT NULL DEFAULT 'confirmed',
    demand_source public.demand_source_enum NOT NULL,
    solver_version text NOT NULL,
    solver_status text NOT NULL,
    status public.allocation_run_status_enum NOT NULL DEFAULT 'generated',
    households_requested integer NOT NULL CHECK (households_requested >= 0),
    complete_packages integer NOT NULL CHECK (complete_packages >= 0),
    unmet_households integer NOT NULL CHECK (unmet_households >= 0),
    minimum_cohort_coverage_bps integer CHECK (minimum_cohort_coverage_bps IS NULL OR minimum_cohort_coverage_bps BETWEEN 0 AND 10000),
    input_hash text NOT NULL CHECK (char_length(input_hash) = 64),
    warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
    diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_allocation_runs_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_allocation_runs_event
        FOREIGN KEY (org_id, event_id) REFERENCES public.distribution_events(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_allocation_runs_policy
        FOREIGN KEY (org_id, policy_version_id) REFERENCES public.policy_versions(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_allocation_runs_creator
        FOREIGN KEY (org_id, created_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.allocation_lines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    run_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    cohort_id uuid NOT NULL,
    group_code text NOT NULL CHECK (char_length(btrim(group_code)) BETWEEN 1 AND 64),
    quantity_base bigint NOT NULL CHECK (quantity_base > 0),
    mapped_quantity bigint NOT NULL CHECK (mapped_quantity > 0),
    is_substitution boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_allocation_lines_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_allocation_lines_run
        FOREIGN KEY (org_id, run_id) REFERENCES public.allocation_runs(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_allocation_lines_lot
        FOREIGN KEY (org_id, lot_id) REFERENCES public.lots(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_allocation_lines_cohort
        FOREIGN KEY (org_id, cohort_id) REFERENCES public.event_cohorts(org_id, id) ON DELETE RESTRICT
);

-- 5. Reservations (Separate from Physical Ledger; Unique (run_id, lot_id))
CREATE TABLE public.reservations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    event_id uuid NOT NULL,
    run_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    quantity_base bigint NOT NULL CHECK (quantity_base > 0),
    state public.reservation_state_enum NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT now(),
    released_at timestamptz,
    CONSTRAINT uq_reservations_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_reservations_run_lot UNIQUE (run_id, lot_id),
    CONSTRAINT uq_reservations_org_run_lot UNIQUE (org_id, run_id, lot_id),
    CONSTRAINT fk_reservations_event
        FOREIGN KEY (org_id, event_id) REFERENCES public.distribution_events(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_reservations_run
        FOREIGN KEY (org_id, run_id) REFERENCES public.allocation_runs(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_reservations_lot
        FOREIGN KEY (org_id, lot_id) REFERENCES public.lots(org_id, id) ON DELETE RESTRICT
);

CREATE INDEX idx_reservations_org_lot_state ON public.reservations (org_id, lot_id, state);

-- 6. Reconciliations & Lines
CREATE TABLE public.reconciliations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    event_id uuid NOT NULL,
    approved_run_id uuid NOT NULL,
    status public.reconciliation_status_enum NOT NULL DEFAULT 'finalized',
    completed_packages_actual integer NOT NULL CHECK (completed_packages_actual >= 0),
    discrepancy_reason text,
    submitted_by uuid NOT NULL,
    finalized_by uuid NOT NULL,
    finalized_at timestamptz NOT NULL DEFAULT now(),
    idempotency_key text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_reconciliations_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_reconciliations_org_event UNIQUE (org_id, event_id),
    CONSTRAINT fk_reconciliations_event
        FOREIGN KEY (org_id, event_id) REFERENCES public.distribution_events(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_reconciliations_run
        FOREIGN KEY (org_id, approved_run_id) REFERENCES public.allocation_runs(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_reconciliations_submitter
        FOREIGN KEY (org_id, submitted_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT,
    CONSTRAINT fk_reconciliations_finalizer
        FOREIGN KEY (org_id, finalized_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT
);

CREATE TABLE public.reconciliation_lines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    reconciliation_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    reserved_quantity bigint NOT NULL CHECK (reserved_quantity >= 0),
    actual_quantity bigint NOT NULL CHECK (actual_quantity >= 0),
    released_quantity bigint NOT NULL CHECK (released_quantity >= 0),
    discrepancy_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_reconciliation_lines_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_reconciliation_lines_rec_lot UNIQUE (org_id, reconciliation_id, lot_id),
    CONSTRAINT chk_rec_line_actual_le_reserved CHECK (actual_quantity <= reserved_quantity),
    CONSTRAINT fk_reconciliation_lines_rec
        FOREIGN KEY (org_id, reconciliation_id) REFERENCES public.reconciliations(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_reconciliation_lines_lot
        FOREIGN KEY (org_id, lot_id) REFERENCES public.lots(org_id, id) ON DELETE RESTRICT
);

-- 7. Live Lot Availability View (on_hand - active_reserved)
CREATE OR REPLACE VIEW public.lot_availability
WITH (security_invoker = true) AS
SELECT
    lb.lot_id,
    lb.org_id,
    lb.product_id,
    lb.lot_code,
    lb.eligibility_status,
    lb.approved_cutoff_at,
    lb.revision,
    lb.on_hand,
    COALESCE(SUM(r.quantity_base) FILTER (WHERE r.state = 'active'::public.reservation_state_enum), 0)::bigint AS reserved,
    CASE
        WHEN lb.eligibility_status = 'eligible'::public.eligibility_status_enum THEN
            GREATEST(
                0::bigint,
                lb.on_hand - COALESCE(SUM(r.quantity_base) FILTER (WHERE r.state = 'active'::public.reservation_state_enum), 0)::bigint
            )
        ELSE 0::bigint
    END AS allocatable
FROM public.lot_balances lb
LEFT JOIN public.reservations r
    ON r.org_id = lb.org_id AND r.lot_id = lb.lot_id
GROUP BY
    lb.lot_id, lb.org_id, lb.product_id, lb.lot_code,
    lb.eligibility_status, lb.approved_cutoff_at, lb.revision, lb.on_hand;

-- 8. RLS + Least-Privilege Grants
ALTER TABLE public.distribution_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.distribution_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.event_cohorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_cohorts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.forecast_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.forecast_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.allocation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocation_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.allocation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocation_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reservations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reconciliations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reconciliation_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reconciliation_lines FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.distribution_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.event_cohorts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.forecast_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.allocation_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.allocation_lines FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.reservations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.reconciliations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.reconciliation_lines FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.lot_availability FROM PUBLIC, anon;

GRANT SELECT ON public.distribution_events TO authenticated;
GRANT SELECT ON public.event_cohorts TO authenticated;
GRANT SELECT ON public.forecast_runs TO authenticated;
GRANT SELECT ON public.allocation_runs TO authenticated;
GRANT SELECT ON public.allocation_lines TO authenticated;
GRANT SELECT ON public.reservations TO authenticated;
GRANT SELECT ON public.reconciliations TO authenticated;
GRANT SELECT ON public.reconciliation_lines TO authenticated;
GRANT SELECT ON public.lot_availability TO authenticated;

CREATE POLICY distribution_events_select_member ON public.distribution_events FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY event_cohorts_select_member ON public.event_cohorts FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY forecast_runs_select_member ON public.forecast_runs FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY allocation_runs_select_member ON public.allocation_runs FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY allocation_lines_select_member ON public.allocation_lines FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY reservations_select_member ON public.reservations FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY reconciliations_select_member ON public.reconciliations FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY reconciliation_lines_select_member ON public.reconciliation_lines FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- 9. SECURITY DEFINER Planning & Execution RPCs
CREATE OR REPLACE FUNCTION public.create_distribution_event(
    p_org_id uuid,
    p_event_type text,
    p_starts_at timestamptz,
    p_ends_at timestamptz,
    p_policy_version_id uuid,
    p_demand_source public.demand_source_enum DEFAULT 'confirmed'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_event_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'planner'::public.app_role) THEN
        RAISE EXCEPTION 'forbidden: admin or planner role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_ends_at IS NULL OR p_starts_at IS NULL OR p_ends_at <= p_starts_at THEN
        RAISE EXCEPTION 'event ends_at must be after starts_at' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    INSERT INTO public.distribution_events (
        org_id, event_type, starts_at, ends_at, policy_version_id, demand_source, created_by
    )
    VALUES (
        p_org_id, btrim(p_event_type), p_starts_at, p_ends_at, p_policy_version_id, p_demand_source, v_uid
    )
    RETURNING id INTO v_event_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id, v_uid, 'event.created', 'distribution_event', v_event_id,
        jsonb_build_object('event_type', btrim(p_event_type), 'starts_at', p_starts_at, 'ends_at', p_ends_at)
    );

    RETURN v_event_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_event_cohort(
    p_org_id uuid,
    p_event_id uuid,
    p_template_id uuid,
    p_cohort_code text,
    p_confirmed_count integer DEFAULT NULL,
    p_manual_estimate integer DEFAULT NULL,
    p_expected_count integer DEFAULT 0,
    p_minimum_packages integer DEFAULT 0
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_evt public.distribution_events%ROWTYPE;
    v_cohort_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'planner'::public.app_role) THEN
        RAISE EXCEPTION 'forbidden: admin or planner role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT * INTO v_evt FROM public.distribution_events WHERE org_id = p_org_id AND id = p_event_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'event not found in organization' USING ERRCODE = 'no_data_found';
    END IF;
    IF v_evt.status <> 'draft'::public.event_status_enum THEN
        RAISE EXCEPTION 'cannot modify cohorts on non-draft event' USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.event_cohorts (
        org_id, event_id, template_id, cohort_code, confirmed_count, manual_estimate, expected_count, minimum_packages
    )
    VALUES (
        p_org_id, p_event_id, p_template_id, btrim(p_cohort_code),
        p_confirmed_count, p_manual_estimate, p_expected_count, p_minimum_packages
    )
    ON CONFLICT (org_id, event_id, cohort_code) DO UPDATE
        SET template_id = EXCLUDED.template_id,
            confirmed_count = EXCLUDED.confirmed_count,
            manual_estimate = EXCLUDED.manual_estimate,
            expected_count = EXCLUDED.expected_count,
            minimum_packages = EXCLUDED.minimum_packages,
            updated_at = now()
    RETURNING id INTO v_cohort_id;

    UPDATE public.distribution_events
    SET revision = revision + 1, updated_at = now()
    WHERE org_id = p_org_id AND id = p_event_id;

    RETURN v_cohort_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_allocation_run(
    p_org_id uuid,
    p_event_id uuid,
    p_policy_version_id uuid,
    p_scenario text,
    p_demand_source public.demand_source_enum,
    p_solver_version text,
    p_solver_status text,
    p_households_requested integer,
    p_complete_packages integer,
    p_unmet_households integer,
    p_minimum_cohort_coverage_bps integer,
    p_input_hash text,
    p_lines jsonb,
    p_warnings jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_run_id uuid;
    v_line jsonb;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'planner'::public.app_role) THEN
        RAISE EXCEPTION 'forbidden: admin or planner role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    INSERT INTO public.allocation_runs (
        org_id, event_id, policy_version_id, scenario, demand_source,
        solver_version, solver_status, status, households_requested,
        complete_packages, unmet_households, minimum_cohort_coverage_bps,
        input_hash, warnings, created_by
    )
    VALUES (
        p_org_id, p_event_id, p_policy_version_id, p_scenario, p_demand_source,
        p_solver_version, p_solver_status, 'generated'::public.allocation_run_status_enum,
        p_households_requested, p_complete_packages, p_unmet_households,
        p_minimum_cohort_coverage_bps, p_input_hash, COALESCE(p_warnings, '[]'::jsonb), v_uid
    )
    RETURNING id INTO v_run_id;

    FOR v_line IN SELECT * FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb))
    LOOP
        INSERT INTO public.allocation_lines (
            org_id, run_id, lot_id, cohort_id, group_code, quantity_base, mapped_quantity, is_substitution
        )
        VALUES (
            p_org_id,
            v_run_id,
            (v_line->>'lot_id')::uuid,
            (v_line->>'cohort_id')::uuid,
            v_line->>'group_code',
            (v_line->>'quantity_base')::bigint,
            (v_line->>'mapped_quantity')::bigint,
            COALESCE((v_line->>'is_substitution')::boolean, false)
        );
    END LOOP;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id, v_uid, 'allocation_run.generated', 'allocation_run', v_run_id,
        jsonb_build_object('event_id', p_event_id, 'solver_status', p_solver_status, 'complete_packages', p_complete_packages)
    );

    RETURN v_run_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_allocation_run(
    p_org_id uuid,
    p_event_id uuid,
    p_run_id uuid,
    p_expected_event_revision integer,
    p_expected_lot_revisions jsonb DEFAULT NULL,
    p_acknowledge_shortage boolean DEFAULT false,
    p_idempotency_key text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_payload_hash text;
    v_existing public.idempotency_records%ROWTYPE;
    v_evt public.distribution_events%ROWTYPE;
    v_run public.allocation_runs%ROWTYPE;
    v_lot_rec RECORD;
    v_lot public.lots%ROWTYPE;
    v_on_hand bigint;
    v_reserved bigint;
    v_expected_rev integer;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- ADV-08: Only admin may approve/reserve a plan
    v_role := public.auth_org_role(p_org_id);
    IF v_role IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required to approve plan'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        v_payload_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(
            jsonb_build_object('event_id', p_event_id, 'run_id', p_run_id, 'rev', p_expected_event_revision)::text,
            'UTF8'
        )), 'hex');
        SELECT * INTO v_existing
        FROM public.idempotency_records
        WHERE org_id = p_org_id AND operation = 'approve_allocation_run' AND idempotency_key = p_idempotency_key
        FOR UPDATE;

        IF FOUND THEN
            IF v_existing.payload_hash <> v_payload_hash THEN
                RAISE EXCEPTION 'idempotency conflict on approve_allocation_run' USING ERRCODE = 'unique_violation';
            END IF;
            RETURN (v_existing.response_json->>'run_id')::uuid;
        END IF;
    END IF;

    SELECT * INTO v_evt
    FROM public.distribution_events
    WHERE org_id = p_org_id AND id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'event not found in organization' USING ERRCODE = 'no_data_found';
    END IF;

    IF v_evt.status <> 'draft'::public.event_status_enum THEN
        RAISE EXCEPTION 'event is not in draft status (current: %)', v_evt.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF v_evt.revision <> p_expected_event_revision THEN
        RAISE EXCEPTION 'stale event revision: expected %, actual %', p_expected_event_revision, v_evt.revision
            USING ERRCODE = 'serialization_failure';
    END IF;

    SELECT * INTO v_run
    FROM public.allocation_runs
    WHERE org_id = p_org_id AND id = p_run_id AND event_id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'allocation run not found for event' USING ERRCODE = 'no_data_found';
    END IF;

    IF v_run.status <> 'generated'::public.allocation_run_status_enum THEN
        RAISE EXCEPTION 'allocation run is not approvable (status: %)', v_run.status
            USING ERRCODE = 'check_violation';
    END IF;

    IF v_run.solver_status NOT IN ('optimal', 'feasible_not_proven') THEN
        RAISE EXCEPTION 'solver_status % cannot be approved', v_run.solver_status
            USING ERRCODE = 'check_violation';
    END IF;

    IF v_run.unmet_households > 0 AND NOT p_acknowledge_shortage THEN
        RAISE EXCEPTION 'shortage acknowledgement required when unmet_households > 0'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    -- Lock all referenced lots in deterministic lot_id ASC order to prevent deadlocks & oversell (Fixture E)
    FOR v_lot_rec IN
        SELECT al.lot_id, SUM(al.quantity_base)::bigint AS needed
        FROM public.allocation_lines al
        WHERE al.org_id = p_org_id AND al.run_id = p_run_id
        GROUP BY al.lot_id
        ORDER BY al.lot_id ASC
    LOOP
        SELECT * INTO v_lot
        FROM public.lots
        WHERE org_id = p_org_id AND id = v_lot_rec.lot_id
        FOR UPDATE;

        IF v_lot.eligibility_status <> 'eligible'::public.eligibility_status_enum THEN
            RAISE EXCEPTION 'lot % is not eligible (status: %)', v_lot.lot_code, v_lot.eligibility_status
                USING ERRCODE = 'check_violation';
        END IF;

        IF v_lot.approved_cutoff_at IS NULL OR v_lot.approved_cutoff_at < v_evt.ends_at THEN
            RAISE EXCEPTION 'lot % cutoff does not cover event end time', v_lot.lot_code
                USING ERRCODE = 'check_violation';
        END IF;

        IF p_expected_lot_revisions IS NOT NULL AND (p_expected_lot_revisions ? v_lot.id::text) THEN
            v_expected_rev := (p_expected_lot_revisions->>v_lot.id::text)::integer;
            IF v_lot.revision <> v_expected_rev THEN
                RAISE EXCEPTION 'stale lot revision for %: expected %, actual %',
                    v_lot.lot_code, v_expected_rev, v_lot.revision
                    USING ERRCODE = 'serialization_failure';
            END IF;
        END IF;

        SELECT COALESCE(SUM(signed_quantity), 0)::bigint INTO v_on_hand
        FROM public.inventory_movements
        WHERE org_id = p_org_id AND lot_id = v_lot.id;

        SELECT COALESCE(SUM(quantity_base), 0)::bigint INTO v_reserved
        FROM public.reservations
        WHERE org_id = p_org_id AND lot_id = v_lot.id AND state = 'active'::public.reservation_state_enum;

        IF (v_on_hand - v_reserved) < v_lot_rec.needed THEN
            RAISE EXCEPTION 'insufficient allocatable stock on lot %: available %, needed %',
                v_lot.lot_code, (v_on_hand - v_reserved), v_lot_rec.needed
                USING ERRCODE = 'check_violation';
        END IF;

        INSERT INTO public.reservations (org_id, event_id, run_id, lot_id, quantity_base, state)
        VALUES (p_org_id, p_event_id, p_run_id, v_lot.id, v_lot_rec.needed, 'active'::public.reservation_state_enum);
    END LOOP;

    UPDATE public.allocation_runs
    SET status = 'approved'::public.allocation_run_status_enum,
        updated_at = now()
    WHERE org_id = p_org_id AND id = p_run_id;

    UPDATE public.distribution_events
    SET status = 'approved'::public.event_status_enum,
        approved_run_id = p_run_id,
        revision = revision + 1,
        updated_at = now()
    WHERE org_id = p_org_id AND id = p_event_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id, v_uid, 'allocation_run.approved', 'distribution_event', p_event_id,
        jsonb_build_object('run_id', p_run_id, 'complete_packages', v_run.complete_packages)
    );

    IF p_idempotency_key IS NOT NULL THEN
        INSERT INTO public.idempotency_records (org_id, operation, idempotency_key, payload_hash, response_json)
        VALUES (
            p_org_id, 'approve_allocation_run', p_idempotency_key, v_payload_hash,
            jsonb_build_object('run_id', p_run_id)
        );
    END IF;

    RETURN p_run_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.withdraw_or_cancel_event(
    p_org_id uuid,
    p_event_id uuid,
    p_target_status public.event_status_enum,
    p_reason text,
    p_idempotency_key text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_payload_hash text;
    v_existing public.idempotency_records%ROWTYPE;
    v_evt public.distribution_events%ROWTYPE;
    v_released_count integer := 0;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_target_status NOT IN ('draft'::public.event_status_enum, 'canceled'::public.event_status_enum) THEN
        RAISE EXCEPTION 'target status must be draft or canceled' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_reason IS NULL OR char_length(btrim(p_reason)) = 0 THEN
        RAISE EXCEPTION 'reason is required' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        v_payload_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(
            jsonb_build_object('event_id', p_event_id, 'target', p_target_status, 'reason', btrim(p_reason))::text,
            'UTF8'
        )), 'hex');
        SELECT * INTO v_existing
        FROM public.idempotency_records
        WHERE org_id = p_org_id AND operation = 'withdraw_or_cancel_event' AND idempotency_key = p_idempotency_key
        FOR UPDATE;

        IF FOUND THEN
            IF v_existing.payload_hash <> v_payload_hash THEN
                RAISE EXCEPTION 'idempotency conflict on withdraw_or_cancel_event' USING ERRCODE = 'unique_violation';
            END IF;
            RETURN;
        END IF;
    END IF;

    SELECT * INTO v_evt
    FROM public.distribution_events
    WHERE org_id = p_org_id AND id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'event not found in organization' USING ERRCODE = 'no_data_found';
    END IF;

    IF v_evt.status = 'completed'::public.event_status_enum THEN
        RAISE EXCEPTION 'completed event cannot be withdrawn or canceled' USING ERRCODE = 'check_violation';
    END IF;

    IF v_evt.approved_run_id IS NOT NULL THEN
        UPDATE public.reservations
        SET state = 'released'::public.reservation_state_enum,
            released_at = now()
        WHERE org_id = p_org_id
          AND run_id = v_evt.approved_run_id
          AND state = 'active'::public.reservation_state_enum;
        GET DIAGNOSTICS v_released_count = ROW_COUNT;

        UPDATE public.allocation_runs
        SET status = CASE
                WHEN p_target_status = 'canceled'::public.event_status_enum THEN 'canceled'::public.allocation_run_status_enum
                ELSE 'superseded'::public.allocation_run_status_enum
            END,
            updated_at = now()
        WHERE org_id = p_org_id AND id = v_evt.approved_run_id;
    END IF;

    UPDATE public.distribution_events
    SET status = p_target_status,
        approved_run_id = NULL,
        revision = revision + 1,
        updated_at = now()
    WHERE org_id = p_org_id AND id = p_event_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason, changes_summary)
    VALUES (
        p_org_id, v_uid,
        CASE WHEN p_target_status = 'canceled'::public.event_status_enum THEN 'event.canceled' ELSE 'event.withdrawn' END,
        'distribution_event', p_event_id, btrim(p_reason),
        jsonb_build_object('released_reservations', v_released_count)
    );

    IF p_idempotency_key IS NOT NULL THEN
        INSERT INTO public.idempotency_records (org_id, operation, idempotency_key, payload_hash, response_json)
        VALUES (
            p_org_id, 'withdraw_or_cancel_event', p_idempotency_key, v_payload_hash,
            jsonb_build_object('released_reservations', v_released_count)
        );
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_reconciliation(
    p_org_id uuid,
    p_event_id uuid,
    p_actual_packages integer,
    p_actual_lines jsonb,
    p_discrepancy_reason text DEFAULT NULL,
    p_idempotency_key text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_payload_hash text;
    v_existing public.idempotency_records%ROWTYPE;
    v_evt public.distribution_events%ROWTYPE;
    v_rec_id uuid;
    v_res public.reservations%ROWTYPE;
    v_line jsonb;
    v_actual_qty bigint;
    v_lot_id uuid;
    v_actual_map jsonb := '{}'::jsonb;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required to finalize reconciliation'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        v_payload_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(
            jsonb_build_object('event_id', p_event_id, 'pkgs', p_actual_packages, 'lines', p_actual_lines)::text,
            'UTF8'
        )), 'hex');
        SELECT * INTO v_existing
        FROM public.idempotency_records
        WHERE org_id = p_org_id AND operation = 'finalize_reconciliation' AND idempotency_key = p_idempotency_key
        FOR UPDATE;

        IF FOUND THEN
            IF v_existing.payload_hash <> v_payload_hash THEN
                RAISE EXCEPTION 'idempotency conflict on finalize_reconciliation' USING ERRCODE = 'unique_violation';
            END IF;
            RETURN (v_existing.response_json->>'reconciliation_id')::uuid;
        END IF;
    END IF;

    SELECT * INTO v_evt
    FROM public.distribution_events
    WHERE org_id = p_org_id AND id = p_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'event not found in organization' USING ERRCODE = 'no_data_found';
    END IF;

    IF v_evt.status <> 'approved'::public.event_status_enum OR v_evt.approved_run_id IS NULL THEN
        RAISE EXCEPTION 'event must have an active approved plan to reconcile (current status: %)', v_evt.status
            USING ERRCODE = 'check_violation';
    END IF;

    FOR v_line IN SELECT * FROM jsonb_array_elements(COALESCE(p_actual_lines, '[]'::jsonb))
    LOOP
        v_lot_id := (v_line->>'lot_id')::uuid;
        v_actual_qty := (v_line->>'actual_quantity')::bigint;
        IF v_actual_qty < 0 THEN
            RAISE EXCEPTION 'actual_quantity must be nonnegative' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        v_actual_map := v_actual_map || jsonb_build_object(v_lot_id::text, v_actual_qty);
    END LOOP;

    INSERT INTO public.reconciliations (
        org_id, event_id, approved_run_id, status, completed_packages_actual,
        discrepancy_reason, submitted_by, finalized_by, idempotency_key
    )
    VALUES (
        p_org_id, p_event_id, v_evt.approved_run_id, 'finalized'::public.reconciliation_status_enum,
        p_actual_packages, p_discrepancy_reason, v_uid, v_uid, p_idempotency_key
    )
    RETURNING id INTO v_rec_id;

    -- Lock reservations & lots in deterministic lot_id ASC order
    FOR v_res IN
        SELECT r.*
        FROM public.reservations r
        WHERE r.org_id = p_org_id
          AND r.run_id = v_evt.approved_run_id
          AND r.state = 'active'::public.reservation_state_enum
        ORDER BY r.lot_id ASC
        FOR UPDATE
    LOOP
        PERFORM 1 FROM public.lots WHERE org_id = p_org_id AND id = v_res.lot_id FOR UPDATE;

        v_actual_qty := COALESCE((v_actual_map->>v_res.lot_id::text)::bigint, 0);
        IF v_actual_qty > v_res.quantity_base THEN
            RAISE EXCEPTION 'actual_quantity (%) exceeds reserved_quantity (%) for lot %',
                v_actual_qty, v_res.quantity_base, v_res.lot_id
                USING ERRCODE = 'check_violation';
        END IF;

        IF v_actual_qty > 0 THEN
            INSERT INTO public.inventory_movements (
                org_id, lot_id, movement_type, signed_quantity, actor_id, reason
            )
            VALUES (
                p_org_id, v_res.lot_id, 'distribution'::public.movement_type_enum,
                -v_actual_qty, v_uid, 'Event reconciliation ' || v_rec_id::text
            );

            UPDATE public.lots
            SET revision = revision + 1, updated_at = now()
            WHERE org_id = p_org_id AND id = v_res.lot_id;
        END IF;

        INSERT INTO public.reconciliation_lines (
            org_id, reconciliation_id, lot_id, reserved_quantity, actual_quantity, released_quantity
        )
        VALUES (
            p_org_id, v_rec_id, v_res.lot_id, v_res.quantity_base,
            v_actual_qty, v_res.quantity_base - v_actual_qty
        );

        UPDATE public.reservations
        SET state = 'fulfilled'::public.reservation_state_enum,
            released_at = now()
        WHERE org_id = p_org_id AND id = v_res.id;
    END LOOP;

    UPDATE public.distribution_events
    SET status = 'completed'::public.event_status_enum,
        revision = revision + 1,
        updated_at = now()
    WHERE org_id = p_org_id AND id = p_event_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason, changes_summary)
    VALUES (
        p_org_id, v_uid, 'event.reconciled', 'reconciliation', v_rec_id, p_discrepancy_reason,
        jsonb_build_object('event_id', p_event_id, 'completed_packages_actual', p_actual_packages)
    );

    IF p_idempotency_key IS NOT NULL THEN
        INSERT INTO public.idempotency_records (org_id, operation, idempotency_key, payload_hash, response_json)
        VALUES (
            p_org_id, 'finalize_reconciliation', p_idempotency_key, v_payload_hash,
            jsonb_build_object('reconciliation_id', v_rec_id)
        );
    END IF;

    RETURN v_rec_id;
END;
$$;

-- 10. Wire Safety-Invalidation Hook into set_lot_eligibility (T12, REC-02)
CREATE OR REPLACE FUNCTION public.set_lot_eligibility(
    p_org_id uuid,
    p_lot_id uuid,
    p_new_status public.eligibility_status_enum,
    p_reason text,
    p_approved_cutoff_at timestamptz DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_lot public.lots%ROWTYPE;
    v_cutoff timestamptz;
    v_affected_run RECORD;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'operator'::public.app_role) THEN
        RAISE EXCEPTION 'forbidden: admin or operator role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_new_status = 'eligible'::public.eligibility_status_enum AND v_role <> 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: only admin can approve eligibility or release holds'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_reason IS NULL OR char_length(btrim(p_reason)) = 0 THEN
        RAISE EXCEPTION 'reason is required for eligibility change' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT * INTO v_lot
    FROM public.lots
    WHERE org_id = p_org_id AND id = p_lot_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'lot not found in organization' USING ERRCODE = 'no_data_found';
    END IF;

    IF v_lot.eligibility_status IN ('recalled'::public.eligibility_status_enum, 'rejected'::public.eligibility_status_enum)
       AND p_new_status = 'eligible'::public.eligibility_status_enum THEN
        RAISE EXCEPTION 'recalled or rejected stock cannot be restored to eligible'
            USING ERRCODE = 'check_violation';
    END IF;

    v_cutoff := COALESCE(p_approved_cutoff_at, v_lot.approved_cutoff_at);
    IF p_new_status = 'eligible'::public.eligibility_status_enum AND v_cutoff IS NULL THEN
        RAISE EXCEPTION 'approved_cutoff_at is required to mark lot eligible'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    UPDATE public.lots
    SET eligibility_status = p_new_status,
        approved_cutoff_at = v_cutoff,
        hold_reason = CASE WHEN p_new_status IN ('hold', 'recalled', 'rejected') THEN btrim(p_reason) ELSE NULL END,
        revision = revision + 1,
        updated_at = now()
    WHERE org_id = p_org_id AND id = p_lot_id;

    -- T12 Safety Invalidation: if lot becomes hold/recalled/rejected, invalidate all active plans using it
    IF p_new_status IN ('hold'::public.eligibility_status_enum, 'recalled'::public.eligibility_status_enum, 'rejected'::public.eligibility_status_enum) THEN
        FOR v_affected_run IN
            SELECT DISTINCT r.run_id, r.event_id
            FROM public.reservations r
            WHERE r.org_id = p_org_id
              AND r.lot_id = p_lot_id
              AND r.state = 'active'::public.reservation_state_enum
            ORDER BY r.run_id ASC
        LOOP
            UPDATE public.reservations
            SET state = 'released'::public.reservation_state_enum,
                released_at = now()
            WHERE org_id = p_org_id
              AND run_id = v_affected_run.run_id
              AND state = 'active'::public.reservation_state_enum;

            UPDATE public.allocation_runs
            SET status = 'invalidated'::public.allocation_run_status_enum,
                updated_at = now()
            WHERE org_id = p_org_id AND id = v_affected_run.run_id;

            UPDATE public.distribution_events
            SET status = 'draft'::public.event_status_enum,
                approved_run_id = NULL,
                revision = revision + 1,
                updated_at = now()
            WHERE org_id = p_org_id
              AND id = v_affected_run.event_id
              AND status = 'approved'::public.event_status_enum;

            INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason, changes_summary)
            VALUES (
                p_org_id, v_uid, 'plan.invalidated_by_safety_hold', 'allocation_run', v_affected_run.run_id,
                btrim(p_reason),
                jsonb_build_object('lot_id', p_lot_id, 'event_id', v_affected_run.event_id, 'new_lot_status', p_new_status)
            );
        END LOOP;
    END IF;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason, changes_summary)
    VALUES (
        p_org_id, v_uid, 'lot.eligibility_changed', 'lot', p_lot_id, btrim(p_reason),
        jsonb_build_object(
            'from_status', v_lot.eligibility_status,
            'to_status', p_new_status,
            'approved_cutoff_at', v_cutoff
        )
    );

    RETURN v_lot.revision + 1;
END;
$$;

-- 11. Guard record_inventory_movement against undermining active reservations (T04)
CREATE OR REPLACE FUNCTION public.record_inventory_movement(
    p_org_id uuid,
    p_lot_id uuid,
    p_movement_type public.movement_type_enum,
    p_signed_quantity bigint,
    p_reason text,
    p_reference_movement_id uuid DEFAULT NULL,
    p_idempotency_key text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_payload_hash text;
    v_existing public.idempotency_records%ROWTYPE;
    v_on_hand bigint;
    v_reserved bigint;
    v_mov_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'operator'::public.app_role) THEN
        RAISE EXCEPTION 'forbidden: admin or operator role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_signed_quantity IS NULL OR p_signed_quantity = 0 THEN
        RAISE EXCEPTION 'signed_quantity must be nonzero' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_reason IS NULL OR char_length(btrim(p_reason)) = 0 THEN
        RAISE EXCEPTION 'reason is required for inventory movements' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        v_payload_hash := encode(
            pg_catalog.sha256(pg_catalog.convert_to(
                jsonb_build_object(
                    'lot_id', p_lot_id, 'movement_type', p_movement_type,
                    'signed_quantity', p_signed_quantity, 'reason', btrim(p_reason)
                )::text,
                'UTF8'
            )),
            'hex'
        );
        SELECT * INTO v_existing
        FROM public.idempotency_records
        WHERE org_id = p_org_id AND operation = 'record_movement' AND idempotency_key = p_idempotency_key
        FOR UPDATE;

        IF FOUND THEN
            IF v_existing.payload_hash <> v_payload_hash THEN
                RAISE EXCEPTION 'idempotency conflict: different payload for key'
                    USING ERRCODE = 'unique_violation';
            END IF;
            RETURN (v_existing.response_json->>'movement_id')::uuid;
        END IF;
    END IF;

    PERFORM 1 FROM public.lots WHERE org_id = p_org_id AND id = p_lot_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'lot not found in organization' USING ERRCODE = 'no_data_found';
    END IF;

    SELECT COALESCE(SUM(signed_quantity), 0)::bigint INTO v_on_hand
    FROM public.inventory_movements
    WHERE org_id = p_org_id AND lot_id = p_lot_id;

    SELECT COALESCE(SUM(quantity_base), 0)::bigint INTO v_reserved
    FROM public.reservations
    WHERE org_id = p_org_id AND lot_id = p_lot_id AND state = 'active'::public.reservation_state_enum;

    IF (v_on_hand + p_signed_quantity) < 0 THEN
        RAISE EXCEPTION 'insufficient on-hand stock: current %, delta %', v_on_hand, p_signed_quantity
            USING ERRCODE = 'check_violation';
    END IF;

    IF (v_on_hand + p_signed_quantity) < v_reserved THEN
        RAISE EXCEPTION 'stock decrease would undermine active reservations (new on_hand %, reserved %)',
            (v_on_hand + p_signed_quantity), v_reserved
            USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.inventory_movements (
        org_id, lot_id, movement_type, signed_quantity, actor_id, reason,
        reference_movement_id, idempotency_key
    )
    VALUES (
        p_org_id, p_lot_id, p_movement_type, p_signed_quantity, v_uid, btrim(p_reason),
        p_reference_movement_id, p_idempotency_key
    )
    RETURNING id INTO v_mov_id;

    UPDATE public.lots
    SET revision = revision + 1,
        updated_at = now()
    WHERE org_id = p_org_id AND id = p_lot_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason, changes_summary)
    VALUES (
        p_org_id, v_uid, 'inventory_movement.recorded', 'lot', p_lot_id, btrim(p_reason),
        jsonb_build_object(
            'movement_id', v_mov_id, 'movement_type', p_movement_type,
            'signed_quantity', p_signed_quantity, 'new_on_hand', v_on_hand + p_signed_quantity
        )
    );

    IF p_idempotency_key IS NOT NULL THEN
        INSERT INTO public.idempotency_records (org_id, operation, idempotency_key, payload_hash, response_json)
        VALUES (
            p_org_id, 'record_movement', p_idempotency_key, v_payload_hash,
            jsonb_build_object('movement_id', v_mov_id)
        );
    END IF;

    RETURN v_mov_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_distribution_event(uuid, text, timestamptz, timestamptz, uuid, public.demand_source_enum) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_distribution_event(uuid, text, timestamptz, timestamptz, uuid, public.demand_source_enum) TO authenticated;

REVOKE ALL ON FUNCTION public.upsert_event_cohort(uuid, uuid, uuid, text, integer, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_event_cohort(uuid, uuid, uuid, text, integer, integer, integer, integer) TO authenticated;

REVOKE ALL ON FUNCTION public.record_allocation_run(uuid, uuid, uuid, text, public.demand_source_enum, text, text, integer, integer, integer, integer, text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_allocation_run(uuid, uuid, uuid, text, public.demand_source_enum, text, text, integer, integer, integer, integer, text, jsonb, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.approve_allocation_run(uuid, uuid, uuid, integer, jsonb, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_allocation_run(uuid, uuid, uuid, integer, jsonb, boolean, text) TO authenticated;

REVOKE ALL ON FUNCTION public.withdraw_or_cancel_event(uuid, uuid, public.event_status_enum, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_or_cancel_event(uuid, uuid, public.event_status_enum, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.finalize_reconciliation(uuid, uuid, integer, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_reconciliation(uuid, uuid, integer, jsonb, text, text) TO authenticated;

COMMIT;
