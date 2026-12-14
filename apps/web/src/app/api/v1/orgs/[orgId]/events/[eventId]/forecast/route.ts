import { NextRequest, NextResponse } from "next/server";
import { isValidUuid, resolveOrgAuth } from "@/lib/auth";
import { callInternalEngine } from "@/lib/engine";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { querySupabaseRest } from "@/lib/supabase";

export async function POST(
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
    eventType?: string;
    cohortCode?: string;
    targetEventDate?: string;
    confirmedCount?: number | null;
    manualEstimate?: number | null;
  } | null;

  if (!body?.eventType || !body?.cohortCode || !body?.targetEventDate) {
    return apiError(422, "VALIDATION_ERROR", "eventType, cohortCode, and targetEventDate are required", requestId);
  }

  const histRes = await querySupabaseRest<Array<Record<string, unknown>>>(
    auth.ctx.accessToken,
    `demand_observations?org_id=eq.${orgId}&event_type=eq.${encodeURIComponent(body.eventType)}&cohort_code=eq.${encodeURIComponent(body.cohortCode)}&order=event_date.asc`
  );
  if (histRes.error) {
    const mapped = mapPgErrorToStatus(histRes.error.code, histRes.error.message);
    return apiError(mapped.status, mapped.code, histRes.error.message, requestId);
  }

  try {
    const forecast = await callInternalEngine<Record<string, unknown>>("/internal/forecast", {
      event_id: eventId,
      event_type: body.eventType,
      cohort_code: body.cohortCode,
      target_event_date: body.targetEventDate,
      confirmed_count: body.confirmedCount ?? null,
      manual_estimate: body.manualEstimate ?? null,
      history: (histRes.data ?? []).map((row) => ({
        event_date: row.event_date,
        event_type: row.event_type,
        cohort_code: row.cohort_code,
        observation_status: row.observation_status,
        households_confirmed: row.households_confirmed,
        households_arrived: row.households_arrived,
        households_served: row.households_served,
        households_unserved_known: row.households_unserved_known,
      })),
    });
    return NextResponse.json({ forecast, requestId });
  } catch (err) {
    return apiError(
      503,
      "ENGINE_UNAVAILABLE",
      err instanceof Error ? err.message : "Forecast engine error",
      requestId
    );
  }
}
