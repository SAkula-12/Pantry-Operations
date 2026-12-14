import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc, querySupabaseRest } from "@/lib/supabase";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; eventId: string }> }
) {
  const requestId = newRequestId();
  const { orgId, eventId } = await params;
  if (!isValidUuid(eventId)) {
    return apiError(422, "VALIDATION_ERROR", "Invalid eventId format", requestId);
  }

  const auth = await resolveOrgAuth(req, orgId);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const [evtRes, cohRes, runsRes] = await Promise.all([
    querySupabaseRest<unknown[]>(auth.ctx.accessToken, `distribution_events?org_id=eq.${orgId}&id=eq.${eventId}`),
    querySupabaseRest<unknown[]>(auth.ctx.accessToken, `event_cohorts?org_id=eq.${orgId}&event_id=eq.${eventId}`),
    querySupabaseRest<unknown[]>(
      auth.ctx.accessToken,
      `allocation_runs?org_id=eq.${orgId}&event_id=eq.${eventId}&order=created_at.desc`
    ),
  ]);

  if (evtRes.error || cohRes.error || runsRes.error) {
    const err = evtRes.error ?? cohRes.error ?? runsRes.error!;
    const mapped = mapPgErrorToStatus(err.code, err.message);
    return apiError(mapped.status, mapped.code, err.message, requestId);
  }

  const event = (evtRes.data ?? [])[0];
  if (!event) {
    return apiError(404, "NOT_FOUND", "Event not found", requestId);
  }

  return NextResponse.json({
    event,
    cohorts: cohRes.data ?? [],
    runs: runsRes.data ?? [],
    requestId,
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; eventId: string }> }
) {
  const requestId = newRequestId();
  const { orgId, eventId } = await params;
  if (!isValidUuid(eventId)) {
    return apiError(422, "VALIDATION_ERROR", "Invalid eventId format", requestId);
  }

  const auth = await resolveOrgAuth(req, orgId, ["admin", "planner"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    templateId?: string;
    cohortCode?: string;
    confirmedCount?: number | null;
    manualEstimate?: number | null;
    expectedCount?: number;
    minimumPackages?: number;
  } | null;

  if (!body?.templateId || !isValidUuid(body.templateId) || !body?.cohortCode) {
    return apiError(422, "VALIDATION_ERROR", "templateId and cohortCode are required", requestId);
  }

  const rpcRes = await callSupabaseRpc<string>(auth.ctx.accessToken, "upsert_event_cohort", {
    p_org_id: orgId,
    p_event_id: eventId,
    p_template_id: body.templateId,
    p_cohort_code: body.cohortCode,
    p_confirmed_count: body.confirmedCount ?? null,
    p_manual_estimate: body.manualEstimate ?? null,
    p_expected_count: body.expectedCount ?? 0,
    p_minimum_packages: body.minimumPackages ?? 0,
  });

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Failed to update event cohort", requestId);
  }

  return NextResponse.json({ cohortId: rpcRes.data, requestId });
}
