import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc } from "@/lib/supabase";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; eventId: string }> }
) {
  const requestId = newRequestId();
  const { orgId, eventId } = await params;
  if (!isValidUuid(eventId)) {
    return apiError(422, "VALIDATION_ERROR", "Invalid eventId format", requestId);
  }

  const auth = await resolveOrgAuth(req, orgId, ["admin"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    runId?: string;
    expectedEventRevision?: number;
    expectedLotRevisions?: Record<string, number> | null;
    acknowledgeShortage?: boolean;
  } | null;

  if (!body?.runId || !isValidUuid(body.runId) || typeof body.expectedEventRevision !== "number") {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "runId (UUID) and expectedEventRevision (number) are required",
      requestId
    );
  }

  const idempotencyKey = req.headers.get("idempotency-key");
  if (!idempotencyKey) {
    return apiError(422, "VALIDATION_ERROR", "Idempotency-Key header is required for approval", requestId);
  }

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "approve_allocation_run", {
    p_org_id: orgId,
    p_event_id: eventId,
    p_run_id: body.runId,
    p_expected_event_revision: body.expectedEventRevision,
    p_expected_lot_revisions: body.expectedLotRevisions ?? null,
    p_acknowledge_shortage: Boolean(body.acknowledgeShortage),
    p_idempotency_key: idempotencyKey,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(
      mapped.status,
      mapped.code,
      rpcRes.error?.message ?? "Approval failed",
      requestId
    );
  }

  return NextResponse.json({ approvedRunId: rpcRes.data, requestId });
}
