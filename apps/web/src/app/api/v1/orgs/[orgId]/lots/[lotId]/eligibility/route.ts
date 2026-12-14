import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc } from "@/lib/supabase";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; lotId: string }> }
) {
  const requestId = newRequestId();
  const { orgId, lotId } = await params;
  if (!isValidUuid(lotId)) {
    return apiError(422, "VALIDATION_ERROR", "Invalid lotId format", requestId);
  }

  const auth = await resolveOrgAuth(req, orgId, ["admin", "operator"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    eligibilityStatus?: string;
    reason?: string;
    approvedCutoffAt?: string | null;
  } | null;

  if (!body?.eligibilityStatus || !body?.reason) {
    return apiError(422, "VALIDATION_ERROR", "eligibilityStatus and reason are required", requestId);
  }

  if (body.eligibilityStatus === "eligible" && auth.ctx.role !== "admin") {
    return apiError(403, "FORBIDDEN", "Only admin can approve eligibility or release holds", requestId);
  }

  const rpcRes = await callSupabaseRpc<number>(auth.ctx.accessToken, "set_lot_eligibility", {
    p_org_id: orgId,
    p_lot_id: lotId,
    p_new_status: body.eligibilityStatus,
    p_reason: body.reason,
    p_approved_cutoff_at: body.approvedCutoffAt ?? null,
  });

  if (rpcRes.error) {
    const mapped = mapPgErrorToStatus(rpcRes.error.code, rpcRes.error.message);
    return apiError(mapped.status, mapped.code, rpcRes.error.message, requestId);
  }

  return NextResponse.json({ lotId, revision: rpcRes.data, requestId });
}
