// Airwallex Billing client. Credentials come from function secrets only.

export type AirwallexEnv = "sandbox" | "production";

export function airwallexConfigured(): boolean {
  return Boolean(
    (Deno.env.get("AIRWALLEX_CLIENT_ID") ?? "").trim() &&
      (Deno.env.get("AIRWALLEX_API_KEY") ?? "").trim() &&
      (Deno.env.get("AIRWALLEX_WEBHOOK_SECRET") ?? "").trim(),
  );
}

export function airwallexBase(): string {
  const env = (Deno.env.get("AIRWALLEX_ENV") ?? "sandbox").trim().toLowerCase();
  return env === "production"
    ? "https://api.airwallex.com"
    : "https://api.sandbox.airwallex.com";
}

let cached: { token: string; exp: number } | null = null;

export async function airwallexToken(): Promise<string> {
  if (cached && cached.exp - 60_000 > Date.now()) return cached.token;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-client-id": Deno.env.get("AIRWALLEX_CLIENT_ID") ?? "",
    "x-api-key": Deno.env.get("AIRWALLEX_API_KEY") ?? "",
  };
  const loginAs = (Deno.env.get("AIRWALLEX_ACCOUNT_ID") ?? "").trim();
  if (loginAs) headers["x-login-as"] = loginAs;
  const res = await fetch(`${airwallexBase()}/api/v1/authentication/login`, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body?.token) {
    throw new Error(`Airwallex login failed (${res.status})`);
  }
  const exp = Date.parse(body.expires_at ?? "") || Date.now() + 25 * 60_000;
  cached = { token: body.token, exp };
  return body.token;
}

export async function airwallex(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; body: any }> {
  const token = await airwallexToken();
  const res = await fetch(`${airwallexBase()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(25_000),
  });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  return { ok: res.ok, status: res.status, body };
}
