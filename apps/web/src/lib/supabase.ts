export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export function getSupabaseConfig(): SupabaseConfig {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Supabase public configuration (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY) is missing");
  }
  return { url: url.replace(/\/+$/, ""), anonKey };
}

export interface SupabaseRpcResult<T> {
  data: T | null;
  error: { code?: string; message: string } | null;
  status: number;
}

/**
 * Execute a PostgreSQL RPC as the authenticated user (passing their JWT).
 * RLS + SECURITY DEFINER role checks enforce tenant isolation in PostgreSQL.
 */
export async function callSupabaseRpc<T>(
  accessToken: string,
  fnName: string,
  args: Record<string, unknown>
): Promise<SupabaseRpcResult<T>> {
  const { url, anonKey } = getSupabaseConfig();
  const resp = await fetch(`${url}/rest/v1/rpc/${fnName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(args),
    cache: "no-store",
  });

  if (!resp.ok) {
    const errPayload = (await resp.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
    };
    return {
      data: null,
      error: {
        code: errPayload.code,
        message: errPayload.message || `RPC ${fnName} failed with ${resp.status}`,
      },
      status: resp.status,
    };
  }

  const text = await resp.text();
  const data = text ? (JSON.parse(text) as T) : null;
  return { data, error: null, status: resp.status };
}

export async function querySupabaseRest<T>(
  accessToken: string,
  pathWithQuery: string
): Promise<SupabaseRpcResult<T>> {
  const { url, anonKey } = getSupabaseConfig();
  const resp = await fetch(`${url}/rest/v1/${pathWithQuery}`, {
    method: "GET",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    cache: "no-store",
  });

  if (!resp.ok) {
    const errPayload = (await resp.json().catch(() => ({}))) as {
      code?: string;
      message?: string;
    };
    return {
      data: null,
      error: {
        code: errPayload.code,
        message: errPayload.message || `REST query failed with ${resp.status}`,
      },
      status: resp.status,
    };
  }

  const data = (await resp.json()) as T;
  return { data, error: null, status: resp.status };
}
