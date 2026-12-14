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
    movementType?: string;
    signedQuantity?: number;
    reason?: string;
    referenceMovementId?: string | null;
  } | null;

  if (
    !body?.movementType ||
    typeof body.signedQuantity !== "number" ||
    !Number.isInteger(body.signedQuantity) ||
    body.signedQuantity === 0 ||
    !body.reason
  ) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "movementType, nonzero integer signedQuantity, and reason are required",
      requestId
    );
  }

  const idempotencyKey = req.headers.get("idempotency-key") ?? null;

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "record_inventory_movement", {
    p_org_id: orgId,
    p_lot_id: lotId,
    p_movement_type: body.movementType,
    p_signed_quantity: body.signedQuantity,
    p_reason: body.reason,
    p_reference_movement_id: body.referenceMovementId ?? null,
    p_idempotency_key: idempotencyKey,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Movement rejected", requestId);
  }

  return NextResponse.json({ movementId: rpcRes.data, requestId }, { status: 201 });
}
