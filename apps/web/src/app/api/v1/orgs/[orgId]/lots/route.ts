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

  const res = await querySupabaseRest<unknown[]>(
    auth.ctx.accessToken,
    `lot_availability?org_id=eq.${orgId}&order=approved_cutoff_at.asc.nullslast,lot_id.asc`
  );
  if (res.error) {
    const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
    return apiError(mapped.status, mapped.code, res.error.message, requestId);
  }

  return NextResponse.json({ lots: res.data ?? [], requestId });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const requestId = newRequestId();
  const { orgId } = await params;
  const auth = await resolveOrgAuth(req, orgId, ["admin", "operator"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) {
    return apiError(422, "VALIDATION_ERROR", "JSON payload required", requestId);
  }

  const idempotencyKey = req.headers.get("idempotency-key") ?? (body.idempotencyKey as string | undefined) ?? null;

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "receive_lot", {
    p_org_id: orgId,
    p_product_id: body.productId,
    p_lot_code: body.lotCode,
    p_quantity: body.quantity,
    p_received_at: body.receivedAt,
    p_date_type: body.dateType,
    p_label_date: body.labelDate ?? null,
    p_approved_cutoff_at: body.approvedCutoffAt ?? null,
    p_storage_class: body.storageClass ?? "ambient",
    p_request_eligibility: body.eligibilityStatus ?? "pending_review",
    p_reason: body.reason ?? null,
    p_idempotency_key: idempotencyKey,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(
      mapped.status,
      mapped.code,
      rpcRes.error?.message ?? "Failed to receive lot",
      requestId
    );
  }

  return NextResponse.json({ lotId: rpcRes.data, requestId }, { status: 201 });
}
