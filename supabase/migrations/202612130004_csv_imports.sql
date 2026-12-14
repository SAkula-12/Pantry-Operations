-- Migration 0004: CSV Import Batches, Idempotent Row Keys & Aggregate Demand Observations
-- Linked Requirements: IMP-01, IMP-02, ML-02, AUD-01
-- Linked Acceptance Test: T06
-- Guardrails:
--   * Zero recipient/beneficiary PII columns or tables.
--   * Atomic batch commit: one invalid row rolls back the entire batch.
--   * Exact reimport (same source, external_id, payload_hash) is idempotent;
--     changed payload_hash for same (org_id, source, external_id) raises conflict.

BEGIN;

CREATE TYPE public.import_kind_enum AS ENUM ('inventory_receipt', 'demand_history');
CREATE TYPE public.import_status_enum AS ENUM ('committed', 'failed');
CREATE TYPE public.demand_observation_status_enum AS ENUM (
    'complete_arrivals',
    'confirmed_only',
    'served_only_lower_bound',
    'partial'
);

-- 1. Import Batches
CREATE TABLE public.import_batches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    kind public.import_kind_enum NOT NULL,
    source text NOT NULL CHECK (char_length(btrim(source)) BETWEEN 1 AND 80),
    content_hash text NOT NULL CHECK (char_length(content_hash) = 64),
    status public.import_status_enum NOT NULL DEFAULT 'committed',
    total_rows integer NOT NULL CHECK (total_rows >= 0 AND total_rows <= 10000),
    inserted_rows integer NOT NULL CHECK (inserted_rows >= 0),
    skipped_duplicate_rows integer NOT NULL DEFAULT 0 CHECK (skipped_duplicate_rows >= 0),
    actor_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_import_batches_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_import_batches_actor
        FOREIGN KEY (org_id, actor_id) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT
);

-- 2. Import Row Keys (Idempotency & Conflict Detection per Tenant/Source/External ID)
CREATE TABLE public.import_row_keys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    batch_id uuid NOT NULL,
    source text NOT NULL CHECK (char_length(btrim(source)) BETWEEN 1 AND 80),
    external_id text NOT NULL CHECK (char_length(btrim(external_id)) BETWEEN 1 AND 160),
    payload_hash text NOT NULL CHECK (char_length(payload_hash) = 64),
    created_record_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_import_row_keys_org_id_id UNIQUE (org_id, id),
    CONSTRAINT uq_import_row_keys_tenant_source_key UNIQUE (org_id, source, external_id),
    CONSTRAINT fk_import_row_keys_batch
        FOREIGN KEY (org_id, batch_id) REFERENCES public.import_batches(org_id, id) ON DELETE RESTRICT
);

-- 3. Aggregate Historical Demand Observations (No Beneficiary PII)
CREATE TABLE public.demand_observations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    event_date date NOT NULL,
    event_type text NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 80),
    cohort_code text NOT NULL CHECK (char_length(btrim(cohort_code)) BETWEEN 1 AND 64),
    households_confirmed integer CHECK (households_confirmed IS NULL OR households_confirmed >= 0),
    households_arrived integer CHECK (households_arrived IS NULL OR households_arrived >= 0),
    households_served integer CHECK (households_served IS NULL OR households_served >= 0),
    households_unserved_known integer CHECK (households_unserved_known IS NULL OR households_unserved_known >= 0),
    observation_status public.demand_observation_status_enum NOT NULL,
    source_batch_id uuid,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_demand_observations_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_demand_observations_batch
        FOREIGN KEY (org_id, source_batch_id) REFERENCES public.import_batches(org_id, id) ON DELETE RESTRICT
);

-- 4. RLS + Least-Privilege Grants
ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.import_row_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_row_keys FORCE ROW LEVEL SECURITY;
ALTER TABLE public.demand_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.demand_observations FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.import_batches FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.import_row_keys FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.demand_observations FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.import_batches TO authenticated;
GRANT SELECT ON public.import_row_keys TO authenticated;
GRANT SELECT ON public.demand_observations TO authenticated;

CREATE POLICY import_batches_select_member ON public.import_batches
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY import_row_keys_select_member ON public.import_row_keys
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY demand_observations_select_member ON public.demand_observations
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- 5. SECURITY DEFINER Atomic Inventory Import Commit RPC (T06)
-- Accepts validated JSONB array of rows; rolls back entire batch if any row is invalid or conflicts.
CREATE OR REPLACE FUNCTION public.commit_inventory_import_batch(
    p_org_id uuid,
    p_source text,
    p_content_hash text,
    p_rows jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_batch_id uuid;
    v_total integer;
    v_inserted integer := 0;
    v_skipped integer := 0;
    v_row jsonb;
    v_ext_id text;
    v_payload_hash text;
    v_existing_key public.import_row_keys%ROWTYPE;
    v_prod_id uuid;
    v_qty bigint;
    v_date_type public.date_type_enum;
    v_label_date date;
    v_received_at date;
    v_lot_code text;
    v_lot_id uuid;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'operator'::public.app_role) THEN
        RAISE EXCEPTION 'forbidden: admin or operator role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
        RAISE EXCEPTION 'p_rows must be a JSON array' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    v_total := jsonb_array_length(p_rows);
    IF v_total > 10000 THEN
        RAISE EXCEPTION 'batch exceeds 10,000 row P0 limit' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    INSERT INTO public.import_batches (
        org_id, kind, source, content_hash, status, total_rows, inserted_rows, skipped_duplicate_rows, actor_id
    )
    VALUES (
        p_org_id, 'inventory_receipt'::public.import_kind_enum, btrim(p_source), p_content_hash,
        'committed'::public.import_status_enum, v_total, 0, 0, v_uid
    )
    RETURNING id INTO v_batch_id;

    FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
    LOOP
        v_ext_id := btrim(COALESCE(v_row->>'external_id', ''));
        IF v_ext_id = '' THEN
            RAISE EXCEPTION 'external_id is required on every import row' USING ERRCODE = 'invalid_parameter_value';
        END IF;

        v_payload_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(v_row::text, 'UTF8')), 'hex');

        SELECT * INTO v_existing_key
        FROM public.import_row_keys
        WHERE org_id = p_org_id AND source = btrim(p_source) AND external_id = v_ext_id
        FOR UPDATE;

        IF FOUND THEN
            IF v_existing_key.payload_hash <> v_payload_hash THEN
                RAISE EXCEPTION 'import conflict on external_id %: payload changed', v_ext_id
                    USING ERRCODE = 'unique_violation';
            END IF;
            v_skipped := v_skipped + 1;
            CONTINUE;
        END IF;

        v_prod_id := (v_row->>'product_id')::uuid;
        v_qty := (v_row->>'quantity')::bigint;
        v_received_at := (v_row->>'received_at')::date;
        v_date_type := (v_row->>'date_type')::public.date_type_enum;
        v_label_date := NULLIF(v_row->>'label_date', '')::date;
        v_lot_code := COALESCE(NULLIF(btrim(v_row->>'lot_code'), ''), v_ext_id);

        -- Verify product belongs to this org (never infer or cross tenant)
        PERFORM 1 FROM public.products WHERE org_id = p_org_id AND id = v_prod_id AND active = true;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'unknown or inactive product_id % in organization', v_prod_id
                USING ERRCODE = 'foreign_key_violation';
        END IF;

        -- Imported lots cannot bypass admin eligibility review (PRD §4.2): always pending_review or hold
        v_lot_id := public.receive_lot(
            p_org_id := p_org_id,
            p_product_id := v_prod_id,
            p_lot_code := v_lot_code,
            p_quantity := v_qty,
            p_received_at := v_received_at,
            p_date_type := v_date_type,
            p_label_date := v_label_date,
            p_approved_cutoff_at := NULL,
            p_storage_class := COALESCE(NULLIF(btrim(v_row->>'storage_class'), ''), 'ambient'),
            p_request_eligibility := 'pending_review'::public.eligibility_status_enum,
            p_reason := 'CSV import batch ' || v_batch_id::text,
            p_idempotency_key := NULL
        );

        -- Link created_record_id on import_row_keys (inventory_movements is strictly append-only).

        INSERT INTO public.import_row_keys (
            org_id, batch_id, source, external_id, payload_hash, created_record_id
        )
        VALUES (
            p_org_id, v_batch_id, btrim(p_source), v_ext_id, v_payload_hash, v_lot_id
        );

        v_inserted := v_inserted + 1;
    END LOOP;

    UPDATE public.import_batches
    SET inserted_rows = v_inserted,
        skipped_duplicate_rows = v_skipped
    WHERE org_id = p_org_id AND id = v_batch_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, changes_summary)
    VALUES (
        p_org_id, v_uid, 'import_batch.committed', 'import_batch', v_batch_id,
        jsonb_build_object('source', btrim(p_source), 'total_rows', v_total, 'inserted', v_inserted, 'skipped', v_skipped)
    );

    RETURN jsonb_build_object(
        'batch_id', v_batch_id,
        'total_rows', v_total,
        'inserted_rows', v_inserted,
        'skipped_duplicate_rows', v_skipped
    );
END;
$$;

REVOKE ALL ON FUNCTION public.commit_inventory_import_batch(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.commit_inventory_import_batch(uuid, text, text, jsonb) TO authenticated;

COMMIT;
