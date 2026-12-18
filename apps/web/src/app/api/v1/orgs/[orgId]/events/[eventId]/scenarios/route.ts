import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveOrgAuth } from "@/lib/auth";
import { callInternalEngine } from "@/lib/engine";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc } from "@/lib/supabase";

interface EngineAllocateResponse {
  status: string;
  approvable: boolean;
  scenario: string;
  demand_source: string;
  policy_version: number;
  solver_version: string;
  input_hash: string;
  households_requested: number;
  complete_packages: number;
  unmet_households: number;
  minimum_cohort_coverage_bps: number | null;
  picks: Array<{
    lot_id: string;
    cohort_code: string;
    group_code: string;
    quantity_base: number;
    mapped_quantity: number;
    is_substitution: boolean;
  }>;
  warnings: string[];
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; eventId: string }> }
) {
  const requestId = newRequestId();
  const { orgId, eventId } = await params;
  if (!isValidUuid(eventId)) {
    return apiError(422, "VALIDATION_ERROR", "Invalid eventId format", requestId);
  }

  const auth = await resolveOrgAuth(req, orgId, ["admin", "planner"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    scenario?: string;
    enginePayload?: Record<string, unknown>;
    cohortIdsByCode?: Record<string, string>;
    policyVersionId?: string;
  } | null;

  if (!body?.enginePayload || !body?.policyVersionId || !isValidUuid(body.policyVersionId)) {
    return apiError(422, "VALIDATION_ERROR", "enginePayload and valid policyVersionId are required", requestId);
  }

  let engineRes: EngineAllocateResponse;
  try {
    engineRes = await callInternalEngine<EngineAllocateResponse>("/internal/allocate", {
      ...body.enginePayload,
      org_id: orgId,
      event_id: eventId,
      scenario: body.scenario ?? "confirmed",
    });
  } catch (err) {
    return apiError(
      503,
      "ENGINE_UNAVAILABLE",
      err instanceof Error ? err.message : "Allocation engine error",
      requestId
    );
  }

  // Persist validated run metadata & picks in PostgreSQL (scenarios never reserve stock)
  const cohortMap = body.cohortIdsByCode ?? {};
  const missingCohorts = engineRes.picks
    .map((p) => p.cohort_code)
    .filter((code) => !cohortMap[code]);
  if (missingCohorts.length > 0) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      `Missing cohortIdsByCode mapping for cohort(s): ${Array.from(new Set(missingCohorts)).join(", ")}`,
      requestId
    );
  }
  const lines = engineRes.picks.map((p) => ({
    lot_id: p.lot_id,
    cohort_id: cohortMap[p.cohort_code],
    group_code: p.group_code,
    quantity_base: p.quantity_base,
    mapped_quantity: p.mapped_quantity,
    is_substitution: p.is_substitution,
  }));

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "record_allocation_run", {
    p_org_id: orgId,
    p_event_id: eventId,
    p_policy_version_id: body.policyVersionId,
    p_scenario: engineRes.scenario,
    p_demand_source: engineRes.demand_source,
    p_solver_version: engineRes.solver_version,
    p_solver_status: engineRes.status,
    p_households_requested: engineRes.households_requested,
    p_complete_packages: engineRes.complete_packages,
    p_unmet_households: engineRes.unmet_households,
    p_minimum_cohort_coverage_bps: engineRes.minimum_cohort_coverage_bps,
    p_input_hash: engineRes.input_hash,
    p_lines: lines,
    p_warnings: engineRes.warnings,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(
      mapped.status,
      mapped.code,
      rpcRes.error?.message ?? "Failed to record allocation run",
      requestId
    );
  }

  return NextResponse.json({ runId: rpcRes.data, result: engineRes, requestId }, { status: 201 });
}
