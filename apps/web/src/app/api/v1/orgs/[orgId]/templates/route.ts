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
  const auth = await resolveOrgAuth(req, orgId);
  if (!auth.ctx) {
    return apiError(auth.status, auth.status === 401 ? "UNAUTHORIZED" : "FORBIDDEN", auth.message, requestId);
  }

  const [templatesRes, reqsRes] = await Promise.all([
    querySupabaseRest<unknown[]>(
      auth.ctx.accessToken,
      `package_templates?org_id=eq.${orgId}&order=version.desc,cohort_code.asc`
    ),
    querySupabaseRest<unknown[]>(
      auth.ctx.accessToken,
      `package_requirements?org_id=eq.${orgId}&order=group_code.asc`
    ),
  ]);

  if (templatesRes.error || reqsRes.error) {
    const err = templatesRes.error ?? reqsRes.error!;
    const mapped = mapPgErrorToStatus(err.code, err.message);
    return apiError(mapped.status, mapped.code, err.message, requestId);
  }

  return NextResponse.json({
    templates: templatesRes.data ?? [],
    requirements: reqsRes.data ?? [],
    requestId,
  });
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

  return apiError(
    422,
    "USE_POLICY_VERSIONING",
    "Package templates are versioned under policy_versions; use PATCH /settings to publish a new policy version",
    requestId
  );
}
