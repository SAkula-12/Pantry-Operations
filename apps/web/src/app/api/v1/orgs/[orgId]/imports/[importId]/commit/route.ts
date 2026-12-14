import { NextRequest, NextResponse } from "next/server";
import { resolveOrgAuth } from "@/lib/auth";
import { apiError, mapPgErrorToStatus, newRequestId } from "@/lib/errors";
import { callSupabaseRpc } from "@/lib/supabase";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ orgId: string; importId: string }> }
) {
  const requestId = newRequestId();
  const { orgId, importId } = await params;
  const auth = await resolveOrgAuth(req, orgId, ["admin", "operator"]);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const body = (await req.json().catch(() => null)) as {
    source?: string;
    contentHash?: string;
    rows?: unknown[];
  } | null;

  if (!body?.source || !body?.contentHash || !Array.isArray(body?.rows)) {
    return apiError(422, "VALIDATION_ERROR", "source, contentHash, and rows array are required", requestId);
  }

  const rpcRes = await callSupabaseRpc<Record<string, unknown>>(
    auth.ctx.accessToken,
    "commit_inventory_import_batch",
    {
      p_org_id: orgId,
      p_source: body.source,
      p_content_hash: body.contentHash,
      p_rows: body.rows,
    }
  );

  if (rpcRes.error || !rpcRes.data) {
    const mapped = mapPgErrorToStatus(rpcRes.error?.code, rpcRes.error?.message);
    return apiError(mapped.status, mapped.code, rpcRes.error?.message ?? "Import commit failed", requestId);
  }

  return NextResponse.json({ importKey: importId, receipt: rpcRes.data, requestId }, { status: 201 });
}
