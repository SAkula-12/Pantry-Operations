export function getEngineUrl(): string {
  return (process.env.ENGINE_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
}

export async function callInternalEngine<T>(
  path: "/internal/forecast" | "/internal/allocate",
  payload: unknown
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const secret = process.env.ENGINE_SHARED_SECRET;
  if (secret) {
    headers["X-Engine-Secret"] = secret;
  }

  const resp = await fetch(`${getEngineUrl()}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
    cache: "no-store",
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Internal engine ${path} failed (${resp.status}): ${errText}`);
  }
  return (await resp.json()) as T;
}
