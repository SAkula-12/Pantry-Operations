import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { querySupabaseRest } from "@/lib/supabase";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; runId: string }> }
) {
  const requestId = newRequestId();
  const { orgId, runId } = await params;
  if (!isValidUuid(runId)) {
    return apiError(422, "VALIDATION_ERROR", "Invalid runId format", requestId);
  }

  const auth = await resolveOrgAuth(req, orgId);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const [runRes, linesRes] = await Promise.all([
    querySupabaseRest<unknown[]>(auth.ctx.accessToken, `allocation_runs?org_id=eq.${orgId}&id=eq.${runId}`),
    querySupabaseRest<unknown[]>(auth.ctx.accessToken, `allocation_lines?org_id=eq.${orgId}&run_id=eq.${runId}`),
  ]);

  if (runRes.error || linesRes.error) {
    const err = runRes.error ?? linesRes.error!;
    const mapped = mapPgErrorToStatus(err.code, err.message);
    return apiError(mapped.status, mapped.code, err.message, requestId);
  }

  const run = (runRes.data ?? [])[0];
  if (!run) {
    return apiError(404, "NOT_FOUND", "Allocation run not found", requestId);
  }

  return NextResponse.json({ run, lines: linesRes.data ?? [], requestId });
}
