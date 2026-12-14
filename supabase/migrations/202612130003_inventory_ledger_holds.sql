-- Migration 0003: Inventory Lots, Append-Only Ledger, Safety Holds & FEFO Availability
-- Linked Requirements: INV-01, INV-02, INV-03, INV-04, INV-05, AUD-01
-- Linked Acceptance Tests: T03, T04, T05 (DB eligibility & FEFO ordering)
-- Guardrails:
--   * No dangling run_id/event_id references; reservations & plan-invalidation attach in G2/G3 events migration.
--   * Append-only inventory_movements is the sole physical balance source of truth (ADR-004).
--   * No negative balances; consistent lot lock order (id ASC); idempotency_records for safe retries.
--   * Hold release ('eligible') requires admin role; recalled/rejected lots cannot be restored by hold release.

BEGIN;

CREATE TYPE public.date_type_enum AS ENUM ('best_by', 'sell_by', 'use_by', 'discard_by', 'none', 'unknown');
CREATE TYPE public.eligibility_status_enum AS ENUM ('pending_review', 'eligible', 'hold', 'recalled', 'rejected');
CREATE TYPE public.movement_type_enum AS ENUM ('receive', 'count_adjustment', 'distribution', 'discard', 'correction');

-- 1. Idempotency Records (Tenant + Operation Scoped)
CREATE TABLE public.idempotency_records (
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    operation text NOT NULL,
    idempotency_key text NOT NULL,
    payload_hash text NOT NULL CHECK (char_length(payload_hash) = 64),
    response_json jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, operation, idempotency_key)
);

-- 2. Inventory Lots
CREATE TABLE public.lots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    product_id uuid NOT NULL,
    lot_code text NOT NULL CHECK (char_length(btrim(lot_code)) BETWEEN 1 AND 80),
    received_at date NOT NULL,
    date_type public.date_type_enum NOT NULL,
    label_date date,
    approved_cutoff_at timestamptz,
    storage_class text NOT NULL DEFAULT 'ambient' CHECK (storage_class IN ('ambient', 'refrigerated', 'frozen')),
    eligibility_status public.eligibility_status_enum NOT NULL DEFAULT 'pending_review',
    hold_reason text,
    revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_lots_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_lots_product
        FOREIGN KEY (org_id, product_id) REFERENCES public.products(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_lots_creator
        FOREIGN KEY (org_id, created_by) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT
);

CREATE INDEX idx_lots_org_eligibility_cutoff ON public.lots (org_id, eligibility_status, approved_cutoff_at, id);

-- 3. Append-Only Inventory Movements
CREATE TABLE public.inventory_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
    lot_id uuid NOT NULL,
    movement_type public.movement_type_enum NOT NULL,
    signed_quantity bigint NOT NULL CHECK (signed_quantity <> 0),
    occurred_at timestamptz NOT NULL DEFAULT now(),
    actor_id uuid NOT NULL,
    reason text,
    reference_movement_id uuid,
    source_batch_id uuid,
    idempotency_key text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_inventory_movements_org_id_id UNIQUE (org_id, id),
    CONSTRAINT fk_movements_lot
        FOREIGN KEY (org_id, lot_id) REFERENCES public.lots(org_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_movements_actor
        FOREIGN KEY (org_id, actor_id) REFERENCES public.memberships(org_id, user_id) ON DELETE RESTRICT,
    CONSTRAINT fk_movements_reference
        FOREIGN KEY (org_id, reference_movement_id) REFERENCES public.inventory_movements(org_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX uq_movements_org_idempotency
    ON public.inventory_movements (org_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_movements_org_lot ON public.inventory_movements (org_id, lot_id, occurred_at);

CREATE OR REPLACE FUNCTION public.prevent_movement_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    RAISE EXCEPTION 'inventory_movements is strictly append-only; % is prohibited', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER trg_inventory_movements_append_only
    BEFORE UPDATE OR DELETE ON public.inventory_movements
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_movement_mutation();

-- 4. Computed Ledger Balances View (No Independent Mutable Balance Column)
CREATE OR REPLACE VIEW public.lot_balances
WITH (security_invoker = true) AS
SELECT
    l.id AS lot_id,
    l.org_id,
    l.product_id,
    l.lot_code,
    l.eligibility_status,
    l.date_type,
    l.label_date,
    l.approved_cutoff_at,
    l.revision,
    COALESCE(SUM(m.signed_quantity), 0)::bigint AS on_hand
FROM public.lots l
LEFT JOIN public.inventory_movements m
    ON m.org_id = l.org_id AND m.lot_id = l.id
GROUP BY
    l.id, l.org_id, l.product_id, l.lot_code, l.eligibility_status,
    l.date_type, l.label_date, l.approved_cutoff_at, l.revision;

-- 5. RLS + Least-Privilege Grants
ALTER TABLE public.idempotency_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_records FORCE ROW LEVEL SECURITY;
ALTER TABLE public.lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lots FORCE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.idempotency_records FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.lots FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.inventory_movements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.lot_balances FROM PUBLIC, anon;

GRANT SELECT ON public.lots TO authenticated;
GRANT SELECT ON public.inventory_movements TO authenticated;
GRANT SELECT ON public.lot_balances TO authenticated;

CREATE POLICY lots_select_member ON public.lots
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY movements_select_member ON public.inventory_movements
    FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- 6. SECURITY DEFINER Ledger & Safety RPCs
CREATE OR REPLACE FUNCTION public.receive_lot(
    p_org_id uuid,
    p_product_id uuid,
    p_lot_code text,
    p_quantity bigint,
    p_received_at date,
    p_date_type public.date_type_enum,
    p_label_date date DEFAULT NULL,
    p_approved_cutoff_at timestamptz DEFAULT NULL,
    p_storage_class text DEFAULT 'ambient',
    p_request_eligibility public.eligibility_status_enum DEFAULT 'pending_review',
    p_reason text DEFAULT NULL,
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
    v_effective_status public.eligibility_status_enum;
    v_hold_reason text;
    v_lot_id uuid;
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

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'quantity must be a positive integer' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_lot_code IS NULL OR char_length(btrim(p_lot_code)) = 0 THEN
        RAISE EXCEPTION 'lot_code is required' USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_idempotency_key IS NOT NULL THEN
        v_payload_hash := encode(
            pg_catalog.sha256(pg_catalog.convert_to(
                jsonb_build_object(
                    'product_id', p_product_id, 'lot_code', btrim(p_lot_code),
                    'quantity', p_quantity, 'received_at', p_received_at,
                    'date_type', p_date_type, 'label_date', p_label_date,
                    'approved_cutoff_at', p_approved_cutoff_at
                )::text,
                'UTF8'
            )),
            'hex'
        );
        SELECT * INTO v_existing
        FROM public.idempotency_records
        WHERE org_id = p_org_id AND operation = 'receive_lot' AND idempotency_key = p_idempotency_key
        FOR UPDATE;

        IF FOUND THEN
            IF v_existing.payload_hash <> v_payload_hash THEN
                RAISE EXCEPTION 'idempotency conflict: different payload for key'
                    USING ERRCODE = 'unique_violation';
            END IF;
            RETURN (v_existing.response_json->>'lot_id')::uuid;
        END IF;
    END IF;

    -- Safety rule (INV-02): unknown date_type or missing label_date (except approved 'none') forces hold/pending_review
    v_effective_status := p_request_eligibility;
    v_hold_reason := NULL;

    IF p_date_type = 'unknown'::public.date_type_enum OR (p_date_type <> 'none'::public.date_type_enum AND p_label_date IS NULL) THEN
        v_effective_status := 'hold'::public.eligibility_status_enum;
        v_hold_reason := 'Missing or unknown label date requires authorized review';
    ELSIF v_effective_status = 'eligible'::public.eligibility_status_enum THEN
        IF v_role <> 'admin'::public.app_role OR p_approved_cutoff_at IS NULL THEN
            v_effective_status := 'pending_review'::public.eligibility_status_enum;
        END IF;
    END IF;

    INSERT INTO public.lots (
        org_id, product_id, lot_code, received_at, date_type, label_date,
        approved_cutoff_at, storage_class, eligibility_status, hold_reason, created_by
    )
    VALUES (
        p_org_id, p_product_id, btrim(p_lot_code), p_received_at, p_date_type, p_label_date,
        p_approved_cutoff_at, p_storage_class, v_effective_status, v_hold_reason, v_uid
    )
    RETURNING id INTO v_lot_id;

    INSERT INTO public.inventory_movements (
        org_id, lot_id, movement_type, signed_quantity, actor_id, reason, idempotency_key
    )
    VALUES (
        p_org_id, v_lot_id, 'receive'::public.movement_type_enum, p_quantity, v_uid,
        COALESCE(p_reason, 'Initial receipt'), p_idempotency_key
    )
    RETURNING id INTO v_mov_id;

    INSERT INTO public.audit_events (org_id, actor_id, action, entity_type, entity_id, reason, changes_summary)
    VALUES (
        p_org_id, v_uid, 'lot.received', 'lot', v_lot_id, p_reason,
        jsonb_build_object(
            'movement_id', v_mov_id, 'quantity', p_quantity,
            'eligibility_status', v_effective_status, 'date_type', p_date_type
        )
    );

    IF p_idempotency_key IS NOT NULL THEN
        INSERT INTO public.idempotency_records (org_id, operation, idempotency_key, payload_hash, response_json)
        VALUES (
            p_org_id, 'receive_lot', p_idempotency_key, v_payload_hash,
            jsonb_build_object('lot_id', v_lot_id, 'movement_id', v_mov_id)
        );
    END IF;

    RETURN v_lot_id;
END;
$$;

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

    -- Lock lot row before reading ledger sum
    PERFORM 1 FROM public.lots WHERE org_id = p_org_id AND id = p_lot_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'lot not found in organization' USING ERRCODE = 'no_data_found';
    END IF;

    SELECT COALESCE(SUM(signed_quantity), 0)::bigint INTO v_on_hand
    FROM public.inventory_movements
    WHERE org_id = p_org_id AND lot_id = p_lot_id;

    IF (v_on_hand + p_signed_quantity) < 0 THEN
        RAISE EXCEPTION 'insufficient on-hand stock: current %, delta %', v_on_hand, p_signed_quantity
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
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'operator'::public.app_role) THEN
        RAISE EXCEPTION 'forbidden: admin or operator role required' USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- ADV-07: Only admin can release hold / approve eligibility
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

    -- PRD §3.2: Confirmed recalled/rejected stock cannot be restored by an ordinary hold release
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

CREATE OR REPLACE FUNCTION public.get_eligible_lots_fefo(
    p_org_id uuid,
    p_event_ends_at timestamptz
)
RETURNS TABLE (
    lot_id uuid,
    lot_code text,
    product_id uuid,
    approved_cutoff_at timestamptz,
    on_hand bigint,
    revision integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_org_member(p_org_id) THEN
        RAISE EXCEPTION 'forbidden: organization membership required'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN QUERY
    SELECT
        lb.lot_id,
        lb.lot_code,
        lb.product_id,
        lb.approved_cutoff_at,
        lb.on_hand,
        lb.revision
    FROM public.lot_balances lb
    WHERE lb.org_id = p_org_id
      AND lb.eligibility_status = 'eligible'::public.eligibility_status_enum
      AND lb.on_hand > 0
      AND lb.approved_cutoff_at IS NOT NULL
      AND lb.approved_cutoff_at >= p_event_ends_at
    ORDER BY lb.approved_cutoff_at ASC, lb.lot_id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.receive_lot(uuid, uuid, text, bigint, date, public.date_type_enum, date, timestamptz, text, public.eligibility_status_enum, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_lot(uuid, uuid, text, bigint, date, public.date_type_enum, date, timestamptz, text, public.eligibility_status_enum, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.record_inventory_movement(uuid, uuid, public.movement_type_enum, bigint, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_inventory_movement(uuid, uuid, public.movement_type_enum, bigint, text, uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.set_lot_eligibility(uuid, uuid, public.eligibility_status_enum, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_lot_eligibility(uuid, uuid, public.eligibility_status_enum, text, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.get_eligible_lots_fefo(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_eligible_lots_fefo(uuid, timestamptz) TO authenticated;

COMMIT;
