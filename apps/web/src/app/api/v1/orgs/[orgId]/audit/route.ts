import { NextRequest, NextResponse } from "next/server";
import { resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc } from "@/lib/supabase";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const requestId = newRequestId();
  const { orgId } = await params;
  const auth = await resolveOrgAuth(req, orgId, ["admin"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const limitParam = Number(req.nextUrl.searchParams.get("limit") ?? "50");
  const offsetParam = Number(req.nextUrl.searchParams.get("offset") ?? "0");

  const rpcRes = await callSupabaseRpc<unknown[]>(auth.ctx.accessToken, "get_org_audit_events", {
    p_org_id: orgId,
    p_limit: Number.isFinite(limitParam) ? limitParam : 50,
    p_offset: Number.isFinite(offsetParam) ? offsetParam : 0,
  });

  if (rpcRes.error) {
    const mapped = mapPgErrorToStatus(rpcRes.error.code, rpcRes.error.message);
    return apiError(mapped.status, mapped.code, rpcRes.error.message, requestId);
  }

  return NextResponse.json({ auditEvents: rpcRes.data ?? [], requestId });
}
