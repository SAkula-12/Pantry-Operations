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

  const body = (await req.json().catch(() => null)) as { reason?: string } | null;
  if (!body?.reason) {
    return apiError(422, "VALIDATION_ERROR", "reason is required to withdraw an approved plan", requestId);
  }

  const idempotencyKey = req.headers.get("idempotency-key") ?? null;
  const rpcRes = await callSupabaseRpc<null>(auth.ctx.accessToken, "withdraw_or_cancel_event", {
    p_org_id: orgId,
    p_event_id: eventId,
    p_target_status: "draft",
    p_reason: body.reason,
    p_idempotency_key: idempotencyKey,
  });

  if (rpcRes.error) {
    const mapped = mapPgErrorToStatus(rpcRes.error.code, rpcRes.error.message);
    return apiError(mapped.status, mapped.code, rpcRes.error.message, requestId);
  }

  return NextResponse.json({ eventId, status: "draft", requestId });
}
