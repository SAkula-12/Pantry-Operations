import { NextRequest, NextResponse } from "next/server";
import { resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc, querySupabaseRest } from "@/lib/supabase";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const requestId = newRequestId();
  const { orgId } = await params;
  const auth = await resolveOrgAuth(req, orgId);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const [orgRes, polRes] = await Promise.all([
    querySupabaseRest<unknown[]>(auth.ctx.accessToken, `organizations?id=eq.${orgId}&select=*`),
    querySupabaseRest<unknown[]>(
      auth.ctx.accessToken,
      `policy_versions?org_id=eq.${orgId}&order=version.desc`
    ),
  ]);

  if (orgRes.error || polRes.error) {
    const err = orgRes.error ?? polRes.error!;
    const mapped = mapPgErrorToStatus(err.code, err.message);
    return apiError(mapped.status, mapped.code, err.message, requestId);
  }

  return NextResponse.json({
    organization: (orgRes.data ?? [])[0] ?? null,
    policyVersions: polRes.data ?? [],
    requestId,
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const requestId = newRequestId();
  const { orgId } = await params;
  const auth = await resolveOrgAuth(req, orgId, ["admin"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    eligibilityRules?: Record<string, unknown>;
    substitutions?: Record<string, unknown>;
    objectivePolicy?: string;
    handlingBufferHours?: number;
    requireLabelDate?: boolean;
    reason?: string;
  } | null;

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "publish_policy_version", {
    p_org_id: orgId,
    p_eligibility_rules: body?.eligibilityRules ?? {},
    p_substitutions: body?.substitutions ?? {},
    p_objective_policy: body?.objectivePolicy ?? "fairness_first_lexicographic",
    p_handling_buffer_hours: body?.handlingBufferHours ?? 0,
    p_require_label_date: body?.requireLabelDate ?? true,
    p_reason: body?.reason ?? "Policy settings updated",
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Failed to update policy", requestId);
  }

  return NextResponse.json({ policyVersionId: rpcRes.data, requestId });
}
