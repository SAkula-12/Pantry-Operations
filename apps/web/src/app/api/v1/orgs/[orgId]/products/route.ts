import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveOrgAuth } from "@/lib/auth";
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
    `products?org_id=eq.${orgId}&order=code.asc`
  );
  if (res.error) {
    const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
    return apiError(mapped.status, mapped.code, res.error.message, requestId);
  }
  return NextResponse.json({ products: res.data ?? [], requestId });
}

export async function POST(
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
    categoryId?: string;
    unitId?: string;
    code?: string;
    name?: string;
    storageClass?: string;
  } | null;

  if (!body?.categoryId || !isValidUuid(body.categoryId) || !body?.unitId || !isValidUuid(body.unitId) || !body?.code || !body?.name) {
    return apiError(422, "VALIDATION_ERROR", "categoryId, unitId, code, and name are required", requestId);
  }

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "create_product", {
    p_org_id: orgId,
    p_category_id: body.categoryId,
    p_unit_id: body.unitId,
    p_code: body.code,
    p_name: body.name,
    p_storage_class: body.storageClass ?? "ambient",
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Failed to create product", requestId);
  }

  return NextResponse.json({ productId: rpcRes.data, requestId }, { status: 201 });
}
