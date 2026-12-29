// Airwallex webhook signature: HMAC-SHA256 hex of (x-timestamp + raw body).
// x-timestamp is milliseconds, used exactly as received.

const encoder = new TextEncoder();

export async function hmacHex(
  secret: string,
  message: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function safeEqual(a: string, b: string): boolean {
  const ea = encoder.encode(a);
  const eb = encoder.encode(b);
  let r = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++)
    r |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return r === 0;
}

export async function verifyAirwallexSignature(opts: {
  secret: string;
  timestamp: string;
  rawBody: string;
  signature: string;
  nowMs?: number;
  toleranceMs?: number;
}): Promise<boolean> {
  if (!opts.secret || !opts.timestamp || !opts.signature) return false;
  const expected = await hmacHex(opts.secret, opts.timestamp + opts.rawBody);
  if (!safeEqual(expected, opts.signature.toLowerCase())) return false;
  const ts = Number(opts.timestamp);
  if (!Number.isFinite(ts)) return false;
  const now = opts.nowMs ?? Date.now();
  const tolerance = opts.toleranceMs ?? 5 * 60 * 1000;
  return Math.abs(now - ts) <= tolerance;
}

/** Airwallex invoice amounts are major units (dollars). */
export function majorToCents(amount: unknown): number | null {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

export function paymentMatchesInvoice(opts: {
  currency: unknown;
  totalAmount: unknown;
  expectedCents: number;
  expectedCurrency: string;
}): boolean {
  if (String(opts.currency ?? "").toUpperCase() !== opts.expectedCurrency)
    return false;
  const cents = majorToCents(opts.totalAmount);
  return cents === opts.expectedCents;
}
