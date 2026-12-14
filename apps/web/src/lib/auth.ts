import { NextRequest } from "next/server";
import { callSupabaseRpc, getSupabaseConfig } from "./supabase";

export type AppRole = "admin" | "operator" | "planner" | "viewer";

export interface AuthContext {
  userId: string;
  accessToken: string;
  role?: AppRole;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val: string): boolean {
  return UUID_RE.test(val);
}

export function extractAccessToken(req: NextRequest): string | null {
  const authHeader = req.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = req.cookies.get("sb-access-token")?.value;
  return cookieToken ? cookieToken.trim() : null;
}

export async function resolveUser(req: NextRequest): Promise<AuthContext | null> {
  const token = extractAccessToken(req);
  if (!token) return null;

  const { url, anonKey } = getSupabaseConfig();
  const resp = await fetch(`${url}/auth/v1/user`, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });
  if (!resp.ok) return null;

  const user = (await resp.json()) as { id?: string };
  if (!user.id) return null;
  return { userId: user.id, accessToken: token };
}

export async function resolveOrgAuth(
  req: NextRequest,
  orgId: string,
  allowedRoles?: AppRole[]
): Promise<{ ctx: AuthContext | null; status: 200 | 401 | 403 | 422; message: string }> {
  if (!isValidUuid(orgId)) {
    return { ctx: null, status: 422, message: "Invalid organization ID format" };
  }
  const userCtx = await resolveUser(req);
  if (!userCtx) {
    return { ctx: null, status: 401, message: "Authentication required" };
  }

  const roleRes = await callSupabaseRpc<AppRole | null>(
    userCtx.accessToken,
    "auth_org_role",
    { p_org_id: orgId }
  );
  if (roleRes.error || !roleRes.data) {
    return { ctx: null, status: 403, message: "Organization membership required" };
  }

  if (allowedRoles && !allowedRoles.includes(roleRes.data)) {
    return { ctx: null, status: 403, message: "Insufficient role permissions" };
  }

  return {
    ctx: { ...userCtx, role: roleRes.data },
    status: 200,
    message: "ok",
  };
}
