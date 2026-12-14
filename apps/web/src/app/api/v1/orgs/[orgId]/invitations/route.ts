import { randomBytes } from "node:crypto";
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
  const auth = await resolveOrgAuth(req, orgId, ["admin"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const res = await querySupabaseRest<unknown[]>(
    auth.ctx.accessToken,
    `invitations?org_id=eq.${orgId}&select=id,role,expires_at,consumed_at,revoked_at,created_at&order=created_at.desc`
  );
  if (res.error) {
    const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
    return apiError(mapped.status, mapped.code, res.error.message, requestId);
  }

  return NextResponse.json({ invitations: res.data ?? [], requestId });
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
    role?: string;
    expiresInDays?: number;
  } | null;

  if (!body?.role || !["admin", "operator", "planner", "viewer"].includes(body.role)) {
    return apiError(422, "VALIDATION_ERROR", "Valid role (admin|operator|planner|viewer) is required", requestId);
  }

  const days = Math.min(Math.max(Number(body.expiresInDays ?? 7), 1), 30);
  const expiresAt = new Date(Date.now() + days * 86400_000).toISOString();
  const token = randomBytes(24).toString("hex");

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "create_invitation", {
    p_org_id: orgId,
    p_role: body.role,
    p_token: token,
    p_expires_at: expiresAt,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Failed to create invitation", requestId);
  }

  return NextResponse.json(
    { invitationId: rpcRes.data, token, expiresAt, role: body.role, requestId },
    { status: 201 }
  );
}
