import { NextRequest, NextResponse } from "next/server";
import { resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { querySupabaseRest } from "@/lib/supabase";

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
    `memberships?org_id=eq.${orgId}&select=id,user_id,role,status,created_at&order=created_at.asc`
  );
  if (res.error) {
    const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
    return apiError(mapped.status, mapped.code, res.error.message, requestId);
  }

  return NextResponse.json({ members: res.data ?? [], requestId });
}
