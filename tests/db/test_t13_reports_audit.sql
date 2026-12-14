-- T13: Reporting Views (Incompatible Unit Separation) & Admin Audit Log Verification
-- Linked Requirements: REP-01, AUD-01
-- Assumes test_t01_rls.sql, test_t02_t06_g1.sql, and test_t07_t10_t12_g2_g3.sql have executed.

\set ON_ERROR_STOP on

\i supabase/migrations/202612140006_reporting_views_and_audit.sql

DO $$
DECLARE
    v_admin      uuid := '70000000-0000-4000-8000-000000000031';
    v_viewer     uuid := '70000000-0000-4000-8000-000000000032';
    v_org        uuid;
    v_inv_vw     uuid;
    v_pol        uuid;
    v_unit_can   uuid;
    v_unit_gram  uuid;
    v_cat_prot   uuid;
    v_cat_bulk   uuid;
    v_prod_can   uuid;
    v_prod_bulk  uuid;
    v_unit_rows  integer;
    v_can_total  bigint;
    v_gram_total bigint;
    v_audit_cnt  integer;
    v_caught     boolean;
BEGIN
    SET LOCAL ROLE authenticated;

    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_org := public.create_organization('T13 Reporting Pantry', 'America/New_York');
    v_inv_vw := public.create_invitation(v_org, 'viewer'::public.app_role, 't13-token-viewer-01', now() + interval '1 day');

    PERFORM set_config('request.jwt.claim.sub', v_viewer::text, true);
    PERFORM public.accept_invitation('t13-token-viewer-01', v_org);

    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_pol := public.publish_policy_version(v_org);
    v_unit_can := public.create_unit(v_org, v_pol, 'can', 'discrete'::public.unit_dimension, 'can', 1, 1, 1);
    v_unit_gram := public.create_unit(v_org, v_pol, 'gram', 'weight'::public.unit_dimension, 'gram', 1, 1, 1);
    v_cat_prot := public.create_category(v_org, 'protein', 'Protein', 'can');
    v_cat_bulk := public.create_category(v_org, 'bulk_grain', 'Bulk Grain', 'gram');
    v_prod_can := public.create_product(v_org, v_cat_prot, v_unit_can, 'can_beans', 'Canned Beans', 'ambient');
    v_prod_bulk := public.create_product(v_org, v_cat_bulk, v_unit_gram, 'rice_bulk', 'Bulk Rice', 'ambient');

    -- Receive 10 cans (eligible) and 5000 grams (hold)
    PERFORM public.receive_lot(
        v_org, v_prod_can, 'CAN-10', 10, '2026-12-14',
        'best_by', '2027-06-01', '2027-06-01T23:59:59Z', 'ambient', 'eligible', 'T13 cans'
    );
    PERFORM public.receive_lot(
        v_org, v_prod_bulk, 'GRAIN-5000G', 5000, '2026-12-14',
        'unknown', NULL, NULL, 'ambient', 'pending_review', 'T13 bulk unknown date'
    );

    -- REP-01: Incompatible units (can vs gram) must appear as 2 separate rows, never combined
    SELECT count(*) INTO v_unit_rows FROM public.report_inventory_by_unit WHERE org_id = v_org;
    IF v_unit_rows <> 2 THEN
        RAISE EXCEPTION 'T13 FAIL: Expected 2 separate unit rows, got %', v_unit_rows;
    END IF;

    SELECT eligible_available_total INTO v_can_total
    FROM public.report_inventory_by_unit
    WHERE org_id = v_org AND canonical_unit = 'can';
    IF v_can_total <> 10 THEN
        RAISE EXCEPTION 'T13 FAIL: Expected 10 eligible cans, got %', v_can_total;
    END IF;

    SELECT held_total INTO v_gram_total
    FROM public.report_inventory_by_unit
    WHERE org_id = v_org AND canonical_unit = 'gram';
    IF v_gram_total <> 5000 THEN
        RAISE EXCEPTION 'T13 FAIL: Expected 5000 held grams, got %', v_gram_total;
    END IF;

    -- AUD-01: Admin sees audit trail capturing actors & actions
    SELECT count(*) INTO v_audit_cnt FROM public.get_org_audit_events(v_org, 50, 0);
    IF v_audit_cnt < 5 THEN
        RAISE EXCEPTION 'T13 FAIL: Expected >= 5 audit events, got %', v_audit_cnt;
    END IF;

    -- Viewer cannot call get_org_audit_events (403 / insufficient_privilege)
    PERFORM set_config('request.jwt.claim.sub', v_viewer::text, true);
    v_caught := false;
    BEGIN
        PERFORM * FROM public.get_org_audit_events(v_org, 50, 0);
    EXCEPTION WHEN insufficient_privilege THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'T13 FAIL: Non-admin viewer accessed get_org_audit_events';
    END IF;

    RAISE NOTICE 'T13 Reporting & Audit PostgreSQL Suite PASSED';
END $$;
