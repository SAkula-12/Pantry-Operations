import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc, querySupabaseRest } from "@/lib/supabase";

export async function GET(req: NextRequest) {
  const requestId = newRequestId();
  const user = await resolveUser(req);
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Authentication required", requestId);
  }

  const res = await querySupabaseRest<unknown[]>(
    user.accessToken,
    "organizations?select=id,name,timezone,status,created_at&order=created_at.desc"
  );
  if (res.error) {
    const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
    return apiError(mapped.status, mapped.code, res.error.message, requestId);
  }
  return NextResponse.json({ organizations: res.data ?? [], requestId });
}

export async function POST(req: NextRequest) {
  const requestId = newRequestId();
  const user = await resolveUser(req);
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Authentication required", requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    name?: string;
    timezone?: string;
  } | null;

  if (!body?.name || !body?.timezone) {
    return apiError(422, "VALIDATION_ERROR", "name and timezone are required", requestId, {
      name: !body?.name ? "Required" : "",
      timezone: !body?.timezone ? "Required" : "",
    });
  }

  const rpcRes = await callSupabaseRpc<string>(user.accessToken, "create_organization", {
    p_name: body.name,
    p_timezone: body.timezone,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(
      mapped.status,
      mapped.code,
      rpcRes.error?.message ?? "Failed to create organization",
      requestId
    );
  }

  return NextResponse.json({ orgId: rpcRes.data, requestId }, { status: 201 });
}
