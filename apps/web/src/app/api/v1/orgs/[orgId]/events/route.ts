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
    `distribution_events?org_id=eq.${orgId}&order=starts_at.desc`
  );
  if (res.error) {
    const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
    return apiError(mapped.status, mapped.code, res.error.message, requestId);
  }
  return NextResponse.json({ events: res.data ?? [], requestId });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const requestId = newRequestId();
  const { orgId } = await params;
  const auth = await resolveOrgAuth(req, orgId, ["admin", "planner"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    eventType?: string;
    startsAt?: string;
    endsAt?: string;
    policyVersionId?: string;
    demandSource?: string;
  } | null;

  if (
    !body?.eventType ||
    !body?.startsAt ||
    !body?.endsAt ||
    !body?.policyVersionId ||
    !isValidUuid(body.policyVersionId)
  ) {
    return apiError(
      422,
      "VALIDATION_ERROR",
      "eventType, startsAt, endsAt, and valid policyVersionId are required",
      requestId
    );
  }

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "create_distribution_event", {
    p_org_id: orgId,
    p_event_type: body.eventType,
    p_starts_at: body.startsAt,
    p_ends_at: body.endsAt,
    p_policy_version_id: body.policyVersionId,
    p_demand_source: body.demandSource ?? "confirmed",
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Failed to create event", requestId);
  }

  return NextResponse.json({ eventId: rpcRes.data, requestId }, { status: 201 });
}
