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
    actualPackages?: number;
    actualLines?: Array<{ lot_id: string; actual_quantity: number }>;
    discrepancyReason?: string | null;
  } | null;

  if (
    typeof body?.actualPackages !== "number" ||
    !Number.isInteger(body.actualPackages) ||
    body.actualPackages < 0 ||
    !Array.isArray(body.actualLines)
  ) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "actualPackages (nonnegative integer) and actualLines array are required",
      requestId
    );
  }

  const idempotencyKey = req.headers.get("idempotency-key");
  if (!idempotencyKey) {
    return apiError(422, "VALIDATION_ERROR", "Idempotency-Key header is required for reconciliation", requestId);
  }

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "finalize_reconciliation", {
    p_org_id: orgId,
    p_event_id: eventId,
    p_actual_packages: body.actualPackages,
    p_actual_lines: body.actualLines,
    p_discrepancy_reason: body.discrepancyReason ?? null,
    p_idempotency_key: idempotencyKey,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Reconciliation failed", requestId);
  }

  return NextResponse.json({ reconciliationId: rpcRes.data, requestId });
}
