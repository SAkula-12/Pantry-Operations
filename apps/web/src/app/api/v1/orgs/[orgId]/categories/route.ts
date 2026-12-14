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
    `categories?org_id=eq.${orgId}&order=code.asc`
  );
  if (res.error) {
    const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
    return apiError(mapped.status, mapped.code, res.error.message, requestId);
  }
  return NextResponse.json({ categories: res.data ?? [], requestId });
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
    code?: string;
    name?: string;
    canonicalUnit?: string;
  } | null;

  if (!body?.code || !body?.name || !body?.canonicalUnit) {
    return apiError(422, "VALIDATION_ERROR", "code, name, and canonicalUnit are required", requestId);
  }

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "create_category", {
    p_org_id: orgId,
    p_code: body.code,
    p_name: body.name,
    p_canonical_unit: body.canonicalUnit,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Failed to create category", requestId);
  }

  return NextResponse.json({ categoryId: rpcRes.data, requestId }, { status: 201 });
}
