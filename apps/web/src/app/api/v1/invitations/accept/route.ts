import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveUser } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  const requestId = newRequestId();
  const user = await resolveUser(req);
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Authentication required", requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    token?: string;
    expectedOrgId?: string | null;
  } | null;

  if (!body?.token) {
    return apiError(422, "VALIDATION_ERROR", "Invitation token is required", requestId);
  }
  if (body.expectedOrgId && !isValidUuid(body.expectedOrgId)) {
    return apiError(422, "VALIDATION_ERROR", "expectedOrgId must be a valid UUID", requestId);
  }

  const rpcRes = await callSupabaseRpc<string>(user.accessToken, "accept_invitation", {
    p_token: body.token,
    p_expected_org_id: body.expectedOrgId ?? null,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Invitation rejected", requestId);
  }

  return NextResponse.json({ orgId: rpcRes.data, requestId });
}
