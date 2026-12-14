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
  const auth = await resolveOrgAuth(req, orgId, ["admin", "planner", "viewer"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const [invRes, evtRes] = await Promise.all([
    querySupabaseRest<unknown[]>(
      auth.ctx.accessToken,
      `report_inventory_by_unit?org_id=eq.${orgId}&order=dimension.asc,canonical_unit.asc`
    ),
    querySupabaseRest<unknown[]>(
      auth.ctx.accessToken,
      `report_event_fulfillment?org_id=eq.${orgId}&order=starts_at.desc`
    ),
  ]);

  if (invRes.error || evtRes.error) {
    const err = invRes.error ?? evtRes.error!;
    const mapped = mapPgErrorToStatus(err.code, err.message);
    return apiError(mapped.status, mapped.code, err.message, requestId);
  }

  return NextResponse.json({
    inventoryByUnit: invRes.data ?? [],
    eventFulfillment: evtRes.data ?? [],
    requestId,
  });
}
