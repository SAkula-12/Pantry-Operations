-- T02–T06: Policy Versioning, Ledger/Units, Corrections, Eligibility/FEFO, and Atomic CSV Import
-- Linked Requirements: ORG-02, INV-01..INV-05, IMP-01..IMP-02, AUD-01
-- Assumes test_t01_rls.sql has already created auth.uid() shim and applied Migration 0001.

\set ON_ERROR_STOP on

\i supabase/migrations/202612130002_reference_policies.sql
\i supabase/migrations/202612130003_inventory_ledger_holds.sql
\i supabase/migrations/202612130004_csv_imports.sql

DO $$
DECLARE
    v_alpha_admin   uuid := '70000000-0000-4000-8000-000000000011';
    v_alpha_op      uuid := '70000000-0000-4000-8000-000000000012';
    v_alpha_viewer  uuid := '70000000-0000-4000-8000-000000000014';
    v_beta_admin    uuid := '70000000-0000-4000-8000-000000000015';

    v_org_alpha     uuid;
    v_org_beta      uuid;

    v_inv_op        uuid;
    v_inv_viewer    uuid;

    v_pol_v1        uuid;
    v_pol_v2        uuid;
    v_pol_status    public.policy_status;

    v_unit_pack     uuid;
    v_cat_rice      uuid;
    v_prod_rice     uuid;

    v_lot_early     uuid;
    v_lot_late      uuid;
    v_lot_unknown   uuid;
    v_lot_recalled  uuid;

    v_on_hand       bigint;
    v_status        public.eligibility_status_enum;
    v_mov_1         uuid;
    v_mov_2         uuid;
    v_first_fefo    uuid;
    v_fefo_count    integer;
    v_batch_res     jsonb;
    v_caught        boolean;
BEGIN
    SET LOCAL ROLE authenticated;

    -- Bootstrap two isolated orgs
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    v_org_alpha := public.create_organization('G1 Pantry Alpha', 'America/New_York');

    PERFORM set_config('request.jwt.claim.sub', v_beta_admin::text, true);
    v_org_beta := public.create_organization('G1 Pantry Beta', 'America/Chicago');

    -- Enroll operator and viewer in Org Alpha
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    v_inv_op := public.create_invitation(v_org_alpha, 'operator'::public.app_role, 'g1-token-op-000001', now() + interval '1 day');
    v_inv_viewer := public.create_invitation(v_org_alpha, 'viewer'::public.app_role, 'g1-token-vw-000002', now() + interval '1 day');

    PERFORM set_config('request.jwt.claim.sub', v_alpha_op::text, true);
    PERFORM public.accept_invitation('g1-token-op-000001', v_org_alpha);

    PERFORM set_config('request.jwt.claim.sub', v_alpha_viewer::text, true);
    PERFORM public.accept_invitation('g1-token-vw-000002', v_org_alpha);

    -- T02: Policy Versioning (v1 -> v2 preserves v1 and marks it superseded)
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    v_pol_v1 := public.publish_policy_version(v_org_alpha, '{"require_date": true}'::jsonb, '{}'::jsonb, 'fairness_first_lexicographic', 0, true, 'Initial policy');
    v_pol_v2 := public.publish_policy_version(v_org_alpha, '{"require_date": true}'::jsonb, '{}'::jsonb, 'fairness_first_lexicographic', 24, true, 'Add 24h buffer');

    SELECT status INTO v_pol_status FROM public.policy_versions WHERE org_id = v_org_alpha AND id = v_pol_v1;
    IF v_pol_status <> 'superseded'::public.policy_status THEN
        RAISE EXCEPTION 'T02 FAIL: Expected v1 policy to be superseded, got %', v_pol_status;
    END IF;

    -- Reference data setup
    v_unit_pack := public.create_unit(v_org_alpha, v_pol_v2, 'pack', 'discrete'::public.unit_dimension, 'pack', 1, 1, 1);
    v_cat_rice := public.create_category(v_org_alpha, 'rice', 'Rice', 'pack');
    v_prod_rice := public.create_product(v_org_alpha, v_cat_rice, v_unit_pack, 'rice_pack', 'White Rice 1lb', 'ambient');

    -- T03: Receipts and Units
    -- ADV-09: Viewer cannot receive lot
    PERFORM set_config('request.jwt.claim.sub', v_alpha_viewer::text, true);
    v_caught := false;
    BEGIN
        PERFORM public.receive_lot(v_org_alpha, v_prod_rice, 'RICE-VIEWER-FAIL', 5, '2026-12-13', 'best_by', '2027-01-10');
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T03/ADV-09 FAIL: Viewer was allowed to receive_lot';
    END IF;

    -- Operator receives 0 / negative -> rejected
    PERFORM set_config('request.jwt.claim.sub', v_alpha_op::text, true);
    v_caught := false;
    BEGIN
        PERFORM public.receive_lot(v_org_alpha, v_prod_rice, 'RICE-ZERO', 0, '2026-12-13', 'best_by', '2027-01-10');
    EXCEPTION WHEN invalid_parameter_value THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T03 FAIL: Zero quantity receipt was not rejected';
    END IF;

    -- Unknown date_type -> forced to hold
    v_lot_unknown := public.receive_lot(v_org_alpha, v_prod_rice, 'RICE-UNK', 10, '2026-12-13', 'unknown', NULL);
    SELECT eligibility_status, on_hand INTO v_status, v_on_hand FROM public.lot_balances WHERE lot_id = v_lot_unknown;
    IF v_status <> 'hold'::public.eligibility_status_enum OR v_on_hand <> 10 THEN
        RAISE EXCEPTION 'T03 FAIL: Unknown date lot status=% on_hand=%', v_status, v_on_hand;
    END IF;

    -- Receive 10 packs with valid date (operator -> pending_review until admin approves)
    v_lot_early := public.receive_lot(v_org_alpha, v_prod_rice, 'RICE-EARLY', 10, '2026-12-13', 'best_by', '2026-12-20', NULL, 'ambient', 'eligible', 'Initial receipt', 'idem-recv-1');
    SELECT on_hand INTO v_on_hand FROM public.lot_balances WHERE lot_id = v_lot_early;
    IF v_on_hand <> 10 THEN
        RAISE EXCEPTION 'T03 FAIL: Expected 10 on_hand, got %', v_on_hand;
    END IF;

    -- T04: Ledger and Physical Correction
    v_mov_1 := public.record_inventory_movement(v_org_alpha, v_lot_early, 'count_adjustment'::public.movement_type_enum, -4, 'Damaged 4 packs', NULL, 'idem-adj-1');
    v_mov_2 := public.record_inventory_movement(v_org_alpha, v_lot_early, 'count_adjustment'::public.movement_type_enum, -4, 'Damaged 4 packs', NULL, 'idem-adj-1');
    IF v_mov_1 <> v_mov_2 THEN
        RAISE EXCEPTION 'T04 FAIL: Idempotent retry created a second movement';
    END IF;

    SELECT on_hand INTO v_on_hand FROM public.lot_balances WHERE lot_id = v_lot_early;
    IF v_on_hand <> 6 THEN
        RAISE EXCEPTION 'T04 FAIL: Expected 6 on_hand after -4 adjustment, got %', v_on_hand;
    END IF;

    -- Negative balance rejected
    v_caught := false;
    BEGIN
        PERFORM public.record_inventory_movement(v_org_alpha, v_lot_early, 'discard'::public.movement_type_enum, -10, 'Over-discard', NULL, NULL);
    EXCEPTION WHEN check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T04 FAIL: Negative balance was not rejected';
    END IF;

    -- T05: Safe Eligibility and FEFO
    -- ADV-07: Operator cannot release hold / mark eligible
    v_caught := false;
    BEGIN
        PERFORM public.set_lot_eligibility(v_org_alpha, v_lot_early, 'eligible'::public.eligibility_status_enum, 'Op trying release', '2026-12-20T23:59:59Z');
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T05/ADV-07 FAIL: Operator was allowed to set lot eligible';
    END IF;

    -- Admin approves early and late lots, plus marks recalled lot
    PERFORM set_config('request.jwt.claim.sub', v_alpha_admin::text, true);
    v_lot_late := public.receive_lot(v_org_alpha, v_prod_rice, 'RICE-LATE', 8, '2026-12-13', 'best_by', '2027-01-15', '2027-01-15T23:59:59Z', 'ambient', 'eligible', 'Late lot');
    PERFORM public.set_lot_eligibility(v_org_alpha, v_lot_early, 'eligible'::public.eligibility_status_enum, 'Admin approved cutoff', '2026-12-20T23:59:59Z');

    v_lot_recalled := public.receive_lot(v_org_alpha, v_prod_rice, 'RICE-REC', 5, '2026-12-13', 'use_by', '2026-12-30', NULL, 'ambient', 'pending_review', 'Recalled test');
    PERFORM public.set_lot_eligibility(v_org_alpha, v_lot_recalled, 'recalled'::public.eligibility_status_enum, 'Supplier recall');

    -- Recalled lot cannot be restored to eligible
    v_caught := false;
    BEGIN
        PERFORM public.set_lot_eligibility(v_org_alpha, v_lot_recalled, 'eligible'::public.eligibility_status_enum, 'Try restore', '2026-12-30T23:59:59Z');
    EXCEPTION WHEN check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T05 FAIL: Recalled lot was restored to eligible';
    END IF;

    -- FEFO query for event ending 2026-12-19: excludes hold/recalled, returns v_lot_early first
    SELECT count(*) INTO v_fefo_count FROM public.get_eligible_lots_fefo(v_org_alpha, '2026-12-19T18:00:00Z');
    IF v_fefo_count <> 2 THEN
        RAISE EXCEPTION 'T05 FAIL: Expected 2 FEFO eligible lots, got %', v_fefo_count;
    END IF;
    SELECT lot_id INTO v_first_fefo FROM public.get_eligible_lots_fefo(v_org_alpha, '2026-12-19T18:00:00Z') LIMIT 1;
    IF v_first_fefo <> v_lot_early THEN
        RAISE EXCEPTION 'T05 FAIL: Expected earlier cutoff lot first in FEFO';
    END IF;

    -- T06: Atomic CSV Import & Idempotency
    -- Batch with 1 valid row and 1 invalid row (bad product) must roll back completely
    v_caught := false;
    BEGIN
        PERFORM public.commit_inventory_import_batch(
            v_org_alpha,
            'csv_upload',
            repeat('1', 64),
            jsonb_build_array(
                jsonb_build_object('external_id', 'EXT-001', 'product_id', v_prod_rice, 'quantity', 12, 'received_at', '2026-12-13', 'date_type', 'best_by', 'label_date', '2027-02-01'),
                jsonb_build_object('external_id', 'EXT-002', 'product_id', '00000000-0000-0000-0000-000000000000', 'quantity', 5, 'received_at', '2026-12-13', 'date_type', 'best_by', 'label_date', '2027-02-01')
            )
        );
    EXCEPTION WHEN foreign_key_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T06 FAIL: Invalid row did not block batch';
    END IF;

    -- Verify EXT-001 was NOT committed
    IF EXISTS (SELECT 1 FROM public.import_row_keys WHERE org_id = v_org_alpha AND external_id = 'EXT-001') THEN
        RAISE EXCEPTION 'T06 FAIL: Partial batch commit leaked EXT-001';
    END IF;

    -- Valid batch commits 1 row
    v_batch_res := public.commit_inventory_import_batch(
        v_org_alpha,
        'csv_upload',
        repeat('2', 64),
        jsonb_build_array(
            jsonb_build_object('external_id', 'EXT-001', 'product_id', v_prod_rice, 'quantity', 12, 'received_at', '2026-12-13', 'date_type', 'best_by', 'label_date', '2027-02-01')
        )
    );
    IF (v_batch_res->>'inserted_rows')::int <> 1 THEN
        RAISE EXCEPTION 'T06 FAIL: Expected 1 inserted row, got %', v_batch_res;
    END IF;

    -- Exact reimport is idempotent (0 inserted, 1 skipped)
    v_batch_res := public.commit_inventory_import_batch(
        v_org_alpha,
        'csv_upload',
        repeat('2', 64),
        jsonb_build_array(
            jsonb_build_object('external_id', 'EXT-001', 'product_id', v_prod_rice, 'quantity', 12, 'received_at', '2026-12-13', 'date_type', 'best_by', 'label_date', '2027-02-01')
        )
    );
    IF (v_batch_res->>'inserted_rows')::int <> 0 OR (v_batch_res->>'skipped_duplicate_rows')::int <> 1 THEN
        RAISE EXCEPTION 'T06 FAIL: Exact reimport was not idempotent: %', v_batch_res;
    END IF;

    -- Changed payload for same external_id conflicts
    v_caught := false;
    BEGIN
        PERFORM public.commit_inventory_import_batch(
            v_org_alpha,
            'csv_upload',
            repeat('3', 64),
            jsonb_build_array(
                jsonb_build_object('external_id', 'EXT-001', 'product_id', v_prod_rice, 'quantity', 99, 'received_at', '2026-12-13', 'date_type', 'best_by', 'label_date', '2027-02-01')
            )
        );
    EXCEPTION WHEN unique_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T06 FAIL: Changed duplicate external_id did not conflict';
    END IF;

    RAISE NOTICE 'T02-T06 G1 PostgreSQL Suite PASSED';
END $$;
