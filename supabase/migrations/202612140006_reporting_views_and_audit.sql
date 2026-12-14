-- Migration 0006: Reporting Views (Unit-Separated) & Admin Audit Query RPC
-- Linked Requirements: REP-01, AUD-01
-- Linked Acceptance Test: T13
-- Guardrails:
--   * Incompatible units (discrete vs weight vs volume) are NEVER summed together.
--   * Zero denominator in fulfillment percentage returns NULL (rendered as N/A).
--   * Audit log view/RPC restricted to admin role only; zero recipient PII.

BEGIN;

-- 1. Inventory Summary Grouped Strictly by (org_id, canonical_unit, dimension)
CREATE OR REPLACE VIEW public.report_inventory_by_unit
WITH (security_invoker = true) AS
SELECT
    la.org_id,
    u.canonical_unit,
    u.dimension,
    COUNT(DISTINCT la.lot_id)::integer AS lot_count,
    COALESCE(SUM(la.on_hand), 0)::bigint AS on_hand_total,
    COALESCE(SUM(la.reserved), 0)::bigint AS reserved_total,
    COALESCE(SUM(la.allocatable), 0)::bigint AS eligible_available_total,
    COALESCE(SUM(la.on_hand) FILTER (WHERE la.eligibility_status = 'hold'::public.eligibility_status_enum), 0)::bigint AS held_total,
    COALESCE(SUM(la.on_hand) FILTER (WHERE la.eligibility_status IN ('recalled'::public.eligibility_status_enum, 'rejected'::public.eligibility_status_enum, 'pending_review'::public.eligibility_status_enum)), 0)::bigint AS excluded_total
FROM public.lot_availability la
JOIN public.products p
    ON p.org_id = la.org_id AND p.id = la.product_id
JOIN public.units u
    ON u.org_id = p.org_id AND u.id = p.unit_id
GROUP BY la.org_id, u.canonical_unit, u.dimension;

-- 2. Event Fulfillment & Actuals vs Planned Report View
CREATE OR REPLACE VIEW public.report_event_fulfillment
WITH (security_invoker = true) AS
SELECT
    e.id AS event_id,
    e.org_id,
    e.event_type,
    e.starts_at,
    e.ends_at,
    e.status AS event_status,
    e.demand_source,
    CASE
        WHEN e.status = 'completed'::public.event_status_enum THEN 'actual'
        WHEN ar.id IS NOT NULL THEN 'planned'
        ELSE 'unplanned'
    END AS data_label,
    COALESCE(ar.households_requested, 0)::integer AS households_requested,
    COALESCE(ar.complete_packages, 0)::integer AS complete_packages_planned,
    rec.completed_packages_actual,
    CASE
        WHEN e.status = 'completed'::public.event_status_enum AND COALESCE(ar.households_requested, 0) > 0 THEN
            ROUND((rec.completed_packages_actual::numeric * 100.0) / ar.households_requested::numeric, 2)
        ELSE NULL
    END AS package_fulfillment_pct
FROM public.distribution_events e
LEFT JOIN public.allocation_runs ar
    ON ar.org_id = e.org_id AND ar.id = e.approved_run_id
LEFT JOIN public.reconciliations rec
    ON rec.org_id = e.org_id AND rec.event_id = e.id;

REVOKE ALL ON public.report_inventory_by_unit FROM PUBLIC, anon;
GRANT SELECT ON public.report_inventory_by_unit TO authenticated;

REVOKE ALL ON public.report_event_fulfillment FROM PUBLIC, anon;
GRANT SELECT ON public.report_event_fulfillment TO authenticated;

-- 3. Admin-Only Paginated Audit RPC
CREATE OR REPLACE FUNCTION public.get_org_audit_events(
    p_org_id uuid,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    id uuid,
    actor_id uuid,
    action text,
    entity_type text,
    entity_id uuid,
    request_id text,
    reason text,
    changes_summary jsonb,
    created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_uid uuid;
    v_role public.app_role;
    v_limit integer;
    v_offset integer;
BEGIN
    v_uid := auth.uid();
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_role := public.auth_org_role(p_org_id);
    IF v_role IS DISTINCT FROM 'admin'::public.app_role THEN
        RAISE EXCEPTION 'forbidden: admin role required to view audit log'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    v_limit := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
    v_offset := GREATEST(COALESCE(p_offset, 0), 0);

    RETURN QUERY
    SELECT
        ae.id,
        ae.actor_id,
        ae.action,
        ae.entity_type,
        ae.entity_id,
        ae.request_id,
        ae.reason,
        ae.changes_summary,
        ae.created_at
    FROM public.audit_events ae
    WHERE ae.org_id = p_org_id
    ORDER BY ae.created_at DESC, ae.id DESC
    LIMIT v_limit
    OFFSET v_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.get_org_audit_events(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_org_audit_events(uuid, integer, integer) TO authenticated;

COMMIT;
