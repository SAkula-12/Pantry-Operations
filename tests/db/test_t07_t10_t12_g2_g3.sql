-- T07, T10, T11, T12: Event Validation, Fixture E Concurrency, Cancel/Reconcile, and Post-Approval Safety Hold
-- Linked Requirements: EVT-01, EVT-02, APP-01, APP-02, REC-01, REC-02, AUD-01
-- Assumes test_t01_rls.sql and test_t02_t06_g1.sql have already executed on this database.

\set ON_ERROR_STOP on

\i supabase/migrations/202612140005_events_allocations_reconciliations.sql

DO $$
DECLARE
    v_admin     uuid := '70000000-0000-4000-8000-000000000021';
    v_planner   uuid := '70000000-0000-4000-8000-000000000022';
    v_operator  uuid := '70000000-0000-4000-8000-000000000023';

    v_org       uuid;
    v_inv_pl    uuid;
    v_inv_op    uuid;
    v_pol       uuid;
    v_unit_can  uuid;
    v_cat_prot  uuid;
    v_prod_can  uuid;
    v_tmpl      uuid;
    v_lot_10    uuid;

    v_evt_1     uuid;
    v_evt_2     uuid;
    v_coh_1     uuid;
    v_coh_2     uuid;
    v_run_1     uuid;
    v_run_2     uuid;
    v_rec_1     uuid;
    v_rec_2     uuid;

    v_on_hand   bigint;
    v_reserved  bigint;
    v_alloc     bigint;
    v_evt_stat  public.event_status_enum;
    v_run_stat  public.allocation_run_status_enum;
    v_caught    boolean;
BEGIN
    SET LOCAL ROLE authenticated;

    -- Bootstrap org with admin, planner, operator
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_org := public.create_organization('G3 Pantry', 'America/New_York');
    v_inv_pl := public.create_invitation(v_org, 'planner'::public.app_role, 'g3-token-planner-01', now() + interval '1 day');
    v_inv_op := public.create_invitation(v_org, 'operator'::public.app_role, 'g3-token-operator-02', now() + interval '1 day');

    PERFORM set_config('request.jwt.claim.sub', v_planner::text, true);
    PERFORM public.accept_invitation('g3-token-planner-01', v_org);

    PERFORM set_config('request.jwt.claim.sub', v_operator::text, true);
    PERFORM public.accept_invitation('g3-token-operator-02', v_org);

    -- Admin configures policy, unit, category, product, template, and 10 eligible cans (Fixture E)
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_pol := public.publish_policy_version(v_org);
    v_unit_can := public.create_unit(v_org, v_pol, 'can', 'discrete'::public.unit_dimension, 'can', 1, 1, 1);
    v_cat_prot := public.create_category(v_org, 'protein', 'Protein', 'can');
    v_prod_can := public.create_product(v_org, v_cat_prot, v_unit_can, 'protein_can', 'Canned Beans', 'ambient');

    RESET ROLE;
    INSERT INTO public.package_templates (org_id, policy_version_id, version, cohort_code, label)
    VALUES (v_org, v_pol, 1, 'standard', 'Standard Household')
    RETURNING id INTO v_tmpl;
    SET LOCAL ROLE authenticated;

    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_lot_10 := public.receive_lot(
        v_org, v_prod_can, 'SHARED-TEN-CANS', 10, '2026-12-14',
        'best_by', '2027-06-01', '2027-06-01T23:59:59Z', 'ambient', 'eligible', 'Fixture E stock'
    );

    -- T07: Event validation (ends_at <= starts_at rejected; negative cohort rejected)
    PERFORM set_config('request.jwt.claim.sub', v_planner::text, true);
    v_caught := false;
    BEGIN
        PERFORM public.create_distribution_event(
            v_org, 'weekly', '2026-12-20T18:00:00Z', '2026-12-20T14:00:00Z', v_pol, 'confirmed'
        );
    EXCEPTION WHEN invalid_parameter_value THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T07 FAIL: ends_at <= starts_at was not rejected';
    END IF;

    v_evt_1 := public.create_distribution_event(
        v_org, 'weekly', '2026-12-20T14:00:00Z', '2026-12-20T18:00:00Z', v_pol, 'confirmed'
    );
    v_evt_2 := public.create_distribution_event(
        v_org, 'weekly_b', '2026-12-21T14:00:00Z', '2026-12-21T18:00:00Z', v_pol, 'confirmed'
    );

    v_caught := false;
    BEGIN
        PERFORM public.upsert_event_cohort(v_org, v_evt_1, v_tmpl, 'standard', -1, NULL, -1, 0);
    EXCEPTION WHEN check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T07 FAIL: Negative cohort count was not rejected';
    END IF;

    v_coh_1 := public.upsert_event_cohort(v_org, v_evt_1, v_tmpl, 'standard', 10, NULL, 10, 0);
    v_coh_2 := public.upsert_event_cohort(v_org, v_evt_2, v_tmpl, 'standard', 10, NULL, 10, 0);

    -- Both events independently generate runs requesting the same 10 cans (Fixture E)
    v_run_1 := public.record_allocation_run(
        v_org, v_evt_1, v_pol, 'confirmed', 'confirmed', 'ortools-cpsat-lex-v0.1.0', 'optimal',
        10, 10, 0, 10000, repeat('a', 64),
        jsonb_build_array(jsonb_build_object(
            'lot_id', v_lot_10, 'cohort_id', v_coh_1, 'group_code', 'protein',
            'quantity_base', 10, 'mapped_quantity', 10, 'is_substitution', false
        ))
    );
    v_run_2 := public.record_allocation_run(
        v_org, v_evt_2, v_pol, 'confirmed', 'confirmed', 'ortools-cpsat-lex-v0.1.0', 'optimal',
        10, 10, 0, 10000, repeat('b', 64),
        jsonb_build_array(jsonb_build_object(
            'lot_id', v_lot_10, 'cohort_id', v_coh_2, 'group_code', 'protein',
            'quantity_base', 10, 'mapped_quantity', 10, 'is_substitution', false
        ))
    );

    -- T10 / ADV-08: Planner cannot approve plan
    v_caught := false;
    BEGIN
        PERFORM public.approve_allocation_run(v_org, v_evt_1, v_run_1, 2);
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T10/ADV-08 FAIL: Planner was allowed to approve plan';
    END IF;

    -- T10: Stale event revision rejected
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_caught := false;
    BEGIN
        PERFORM public.approve_allocation_run(v_org, v_evt_1, v_run_1, 1);
    EXCEPTION WHEN serialization_failure THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T10 FAIL: Stale event revision was not rejected';
    END IF;

    -- T10 Fixture E: First approval succeeds and reserves all 10 cans
    PERFORM public.approve_allocation_run(
        v_org, v_evt_1, v_run_1, 2, jsonb_build_object(v_lot_10::text, 1), false, 'idem-app-1'
    );
    SELECT on_hand, reserved, allocatable INTO v_on_hand, v_reserved, v_alloc
    FROM public.lot_availability WHERE lot_id = v_lot_10;
    IF v_on_hand <> 10 OR v_reserved <> 10 OR v_alloc <> 0 THEN
        RAISE EXCEPTION 'T10 FAIL: Expected 10/10/0 after approval, got %/%/%', v_on_hand, v_reserved, v_alloc;
    END IF;

    -- T10 Fixture E: Second competing approval fails (cannot oversell)
    v_caught := false;
    BEGIN
        PERFORM public.approve_allocation_run(v_org, v_evt_2, v_run_2, 2);
    EXCEPTION WHEN check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T10 FAIL Fixture E: Second competing approval was not rejected';
    END IF;

    -- T11: Cancel releases 10 reservations once; on_hand stays 10
    PERFORM public.withdraw_or_cancel_event(v_org, v_evt_1, 'draft'::public.event_status_enum, 'Re-plan needed', 'idem-wd-1');
    PERFORM public.withdraw_or_cancel_event(v_org, v_evt_1, 'draft'::public.event_status_enum, 'Re-plan needed', 'idem-wd-1');

    SELECT on_hand, reserved, allocatable INTO v_on_hand, v_reserved, v_alloc
    FROM public.lot_availability WHERE lot_id = v_lot_10;
    IF v_on_hand <> 10 OR v_reserved <> 0 OR v_alloc <> 10 THEN
        RAISE EXCEPTION 'T11 FAIL: Expected 10/0/10 after withdraw, got %/%/%', v_on_hand, v_reserved, v_alloc;
    END IF;

    -- T12: Post-approval safety hold invalidates plan, releases reservations, and blocks reconciliation
    -- Note: event_2 now approves the 10 cans (revision=2), then operator places hold on lot_10
    PERFORM public.approve_allocation_run(v_org, v_evt_2, v_run_2, 2);
    PERFORM set_config('request.jwt.claim.sub', v_operator::text, true);
    PERFORM public.set_lot_eligibility(v_org, v_lot_10, 'hold'::public.eligibility_status_enum, 'Package damage found');

    SELECT status INTO v_run_stat FROM public.allocation_runs WHERE id = v_run_2;
    SELECT status INTO v_evt_stat FROM public.distribution_events WHERE id = v_evt_2;
    SELECT reserved, allocatable INTO v_reserved, v_alloc FROM public.lot_availability WHERE lot_id = v_lot_10;
    IF v_run_stat <> 'invalidated'::public.allocation_run_status_enum
       OR v_evt_stat <> 'draft'::public.event_status_enum
       OR v_reserved <> 0 OR v_alloc <> 0 THEN
        RAISE EXCEPTION 'T12 FAIL: run_stat=% evt_stat=% res=% alloc=%', v_run_stat, v_evt_stat, v_reserved, v_alloc;
    END IF;

    -- Reconciling invalidated event must be blocked
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_caught := false;
    BEGIN
        PERFORM public.finalize_reconciliation(
            v_org, v_evt_2, 8, jsonb_build_array(jsonb_build_object('lot_id', v_lot_10, 'actual_quantity', 8))
        );
    EXCEPTION WHEN check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T12 FAIL: Reconciliation succeeded on safety-invalidated event';
    END IF;

    -- T11: Release hold as admin, approve new run for event_2 (revision is now 4 after safety invalidation), reconcile actual=8 (2 released)
    PERFORM public.set_lot_eligibility(v_org, v_lot_10, 'eligible'::public.eligibility_status_enum, 'Cleared after inspection', '2027-06-01T23:59:59Z');
    v_run_2 := public.record_allocation_run(
        v_org, v_evt_2, v_pol, 'confirmed', 'confirmed', 'ortools-cpsat-lex-v0.1.0', 'optimal',
        10, 10, 0, 10000, repeat('c', 64),
        jsonb_build_array(jsonb_build_object(
            'lot_id', v_lot_10, 'cohort_id', v_coh_2, 'group_code', 'protein',
            'quantity_base', 10, 'mapped_quantity', 10, 'is_substitution', false
        ))
    );
    PERFORM public.approve_allocation_run(v_org, v_evt_2, v_run_2, 4);

    -- Actual > reserved (11 > 10) must fail
    v_caught := false;
    BEGIN
        PERFORM public.finalize_reconciliation(
            v_org, v_evt_2, 11, jsonb_build_array(jsonb_build_object('lot_id', v_lot_10, 'actual_quantity', 11))
        );
    EXCEPTION WHEN check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T11 FAIL: actual > reserved was not rejected';
    END IF;

    -- Reserve 10, distribute 8, release 2 -> on_hand decreases by 8 only (10 -> 2); retry changes nothing
    v_rec_1 := public.finalize_reconciliation(
        v_org, v_evt_2, 8,
        jsonb_build_array(jsonb_build_object('lot_id', v_lot_10, 'actual_quantity', 8)),
        '2 households no-show', 'idem-rec-1'
    );
    v_rec_2 := public.finalize_reconciliation(
        v_org, v_evt_2, 8,
        jsonb_build_array(jsonb_build_object('lot_id', v_lot_10, 'actual_quantity', 8)),
        '2 households no-show', 'idem-rec-1'
    );
    IF v_rec_1 <> v_rec_2 THEN
        RAISE EXCEPTION 'T11 FAIL: Reconciliation retry returned different id';
    END IF;

    SELECT on_hand, reserved, allocatable INTO v_on_hand, v_reserved, v_alloc
    FROM public.lot_availability WHERE lot_id = v_lot_10;
    IF v_on_hand <> 2 OR v_reserved <> 0 OR v_alloc <> 2 THEN
        RAISE EXCEPTION 'T11 FAIL: Expected 2/0/2 after reconciling 8 of 10, got %/%/%', v_on_hand, v_reserved, v_alloc;
    END IF;

    RAISE NOTICE 'T07, T10, T11, T12 G2/G3 PostgreSQL Suite PASSED';
END $$;
