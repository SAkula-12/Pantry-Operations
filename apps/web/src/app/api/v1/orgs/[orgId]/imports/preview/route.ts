import { NextRequest, NextResponse } from "next/server";
import { resolveOrgAuth } from "@/lib/auth";
import { apiError, newRequestId } from "@/lib/errors";
import { previewInventoryCsv } from "@/lib/imports";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const requestId = newRequestId();
  const { orgId } = await params;
  const auth = await resolveOrgAuth(req, orgId, ["admin", "operator"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as { csvText?: string } | null;
  if (!body?.csvText) {
    return apiError(422, "VALIDATION_ERROR", "csvText is required for preview", requestId);
  }

  try {
    const preview = previewInventoryCsv(body.csvText);
    return NextResponse.json({
      previewOnly: true,
      valid: preview.errors.length === 0,
      ...preview,
      requestId,
    });
  } catch (err) {
    return apiError(
      422,
      "CSV_VALIDATION_ERROR",
      err instanceof Error ? err.message : "Invalid CSV payload",
      requestId
    );
  }
}
