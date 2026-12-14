import { NextRequest, NextResponse } from "next/server";
import { resolveOrgAuth } from "@/lib/auth";
import { buildSafeCsv } from "@/lib/csv";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { querySupabaseRest } from "@/lib/supabase";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; kind: string }> }
) {
  const requestId = newRequestId();
  const { orgId, kind } = await params;

  const auth = await resolveOrgAuth(req, orgId, ["admin", "planner", "viewer"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  if (kind === "inventory") {
    const res = await querySupabaseRest<Array<Record<string, unknown>>>(
      auth.ctx.accessToken,
      `report_inventory_by_unit?org_id=eq.${orgId}&order=dimension.asc,canonical_unit.asc`
    );
    if (res.error) {
      const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
      return apiError(mapped.status, mapped.code, res.error.message, requestId);
    }
    const headers = [
      "canonical_unit",
      "dimension",
      "lot_count",
      "on_hand_total",
      "reserved_total",
      "eligible_available_total",
      "held_total",
      "excluded_total",
    ];
    const csv = buildSafeCsv(headers, res.data ?? []);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="pantryopt-inventory-by-unit.csv"',
        "X-Request-Id": requestId,
      },
    });
  }

  if (kind === "fulfillment") {
    const res = await querySupabaseRest<Array<Record<string, unknown>>>(
      auth.ctx.accessToken,
      `report_event_fulfillment?org_id=eq.${orgId}&order=starts_at.desc`
    );
    if (res.error) {
      const mapped = mapPgErrorToStatus(res.error.code, res.error.message);
      return apiError(mapped.status, mapped.code, res.error.message, requestId);
    }
    const headers = [
      "event_id",
      "event_type",
      "starts_at",
      "ends_at",
      "event_status",
      "demand_source",
      "data_label",
      "households_requested",
      "complete_packages_planned",
      "completed_packages_actual",
      "package_fulfillment_pct",
    ];
    const csv = buildSafeCsv(headers, res.data ?? []);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="pantryopt-event-fulfillment.csv"',
        "X-Request-Id": requestId,
      },
    });
  }

  return apiError(422, "VALIDATION_ERROR", `Unsupported export kind '${kind}'`, requestId);
}
