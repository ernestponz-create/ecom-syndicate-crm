// Signed links for call-recording playback (3 Dec 2026). Pure helpers so they can be unit-tested.
//
// Two signatures:
//  1. CRM link (browser -> call-recording Edge Function): token = base64url({u,exp}) + "." + hex HMAC
//     with a key derived from the service-role key. Lives 5 minutes; only an admin can get one.
//  2. PBX link (Edge Function -> James's recording endpoint):
//     GET <PBX_RECORDING_BASE_URL>?id=<uniqueid>&exp=<unix seconds>&sig=<hex HMAC-SHA256(secret, "<uniqueid>.<exp>")>

const enc = new TextEncoder();

export const UNIQUEID_RE = /^\d{9,12}\.\d{1,8}$/;

export async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", k, enc.encode(msg)),
  );
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const timingSafeEqual = (a: string, b: string) => {
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

const b64url = (s: string) =>
  btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) =>
  atob(
    s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4),
  );

export async function makeLinkToken(
  key: string,
  uniqueid: string,
  exp: number,
) {
  const body = b64url(JSON.stringify({ u: uniqueid, exp }));
  return `${body}.${await hmacHex(key, body)}`;
}

export async function readLinkToken(
  key: string,
  token: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<{ uniqueid: string; exp: number } | null> {
  const [body, sig] = (token ?? "").split(".");
  if (!body || !sig) return null;
  if (!timingSafeEqual(await hmacHex(key, body), sig)) return null;
  try {
    const { u, exp } = JSON.parse(unb64url(body));
    if (typeof u !== "string" || !UNIQUEID_RE.test(u)) return null;
    if (typeof exp !== "number" || exp < nowSec) return null;
    return { uniqueid: u, exp };
  } catch {
    return null;
  }
}

export async function pbxRecordingUrl(
  baseUrl: string,
  secret: string,
  uniqueid: string,
  exp: number,
) {
  const u = new URL(baseUrl);
  u.searchParams.set("id", uniqueid);
  u.searchParams.set("exp", String(exp));
  u.searchParams.set("sig", await hmacHex(secret, `${uniqueid}.${exp}`));
  return u.toString();
}
