// Call recording playback for the CRM's Call history tab (3 Dec 2026). Admins only.
//
// Recordings stay on the PBX (James keeps them 90 days). Nothing is copied into Supabase.
//  POST {uniqueid}  with the signed-in user's token -> admin check -> {play_url, expires_in}
//      play_url points back at this function with a 5-minute signed token (an <audio> tag can't send headers).
//  GET ?t=<token>   -> checks the token, asks the PBX for that call's audio with a 2-minute HMAC-signed URL
//                      and streams it through (Range requests passed on so the player can seek).
// Config (Supabase secrets): PBX_RECORDING_BASE_URL and PBX_RECORDING_SECRET.
// Until both are set, POST answers 503 {code:"not_connected"} with a plain message.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { corsHeaders, OptionsMiddleware } from "../_shared/cors.ts";
import { AuthMiddleware, UserMiddleware } from "../_shared/authentication.ts";
import { getUserSale } from "../_shared/getUserSale.ts";
import {
  hmacHex,
  makeLinkToken,
  pbxRecordingUrl,
  readLinkToken,
  UNIQUEID_RE,
} from "../_shared/recordingLink.ts";

const BASE = Deno.env.get("PBX_RECORDING_BASE_URL") ?? "";
const SECRET = Deno.env.get("PBX_RECORDING_SECRET") ?? "";
const LINK_TTL = 300;
const PBX_TTL = 120;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...corsHeaders,
    },
  });

let linkKeyP: Promise<string> | null = null;
const linkKey = () =>
  (linkKeyP ??= hmacHex(
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    "call-recording-link-v1",
  ));

const notConnected = () =>
  json(503, {
    code: "not_connected",
    message:
      "Recording playback is not connected yet. The phone system's recording link is still being set up.",
  });

async function stream(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const tok = await readLinkToken(
    await linkKey(),
    url.searchParams.get("t") ?? "",
  );
  if (!tok)
    return new Response("Link expired. Press play again.", { status: 403 });
  if (!BASE || !SECRET)
    return new Response("Not connected yet", { status: 503 });
  const exp = Math.floor(Date.now() / 1000) + PBX_TTL;
  const headers: Record<string, string> = {};
  const range = req.headers.get("range");
  if (range) headers["Range"] = range;
  let r: Response;
  try {
    r = await fetch(await pbxRecordingUrl(BASE, SECRET, tok.uniqueid, exp), {
      headers,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    console.error("pbx fetch failed", String(e).slice(0, 120));
    return new Response("The phone system did not answer.", { status: 502 });
  }
  if (r.status === 404)
    return new Response(
      "No recording for this call (none was made, or it is older than 90 days).",
      { status: 404 },
    );
  if (!r.ok && r.status !== 206) {
    console.error("pbx status", r.status);
    return new Response("The phone system refused the request.", {
      status: 502,
    });
  }
  const out = new Headers({
    "Cache-Control": "no-store",
    "Accept-Ranges": "bytes",
  });
  for (const h of ["content-type", "content-length", "content-range"]) {
    const v = r.headers.get(h);
    if (v) out.set(h, v);
  }
  if (!out.has("content-type")) out.set("content-type", "audio/wav");
  return new Response(r.body, { status: r.status, headers: out });
}

async function link(req: Request, uniqueid: unknown): Promise<Response> {
  if (typeof uniqueid !== "string" || !UNIQUEID_RE.test(uniqueid))
    return json(400, {
      code: "bad_request",
      message: "A call id is required.",
    });
  if (!BASE || !SECRET) return notConnected();
  const { data } = await db
    .from("pbx_calls")
    .select("uniqueid")
    .eq("uniqueid", uniqueid)
    .limit(1);
  if (!data?.length)
    return json(404, {
      code: "not_found",
      message: "That call is not in the phone log.",
    });
  const exp = Math.floor(Date.now() / 1000) + LINK_TTL;
  const t = await makeLinkToken(await linkKey(), uniqueid, exp);
  const self = `${Deno.env.get("SUPABASE_URL")}/functions/v1/call-recording`;
  return json(200, {
    play_url: `${self}?t=${encodeURIComponent(t)}`,
    expires_in: LINK_TTL,
  });
}

Deno.serve((req: Request) => {
  if (req.method === "GET" || req.method === "HEAD") return stream(req);
  return OptionsMiddleware(req, (req) =>
    AuthMiddleware(req, (req) =>
      UserMiddleware(req, async (req, user) => {
        if (req.method !== "POST") return json(405, { code: "method" });
        const sale = user ? await getUserSale(user) : null;
        if (!sale || sale.disabled || !sale.administrator)
          return json(403, {
            code: "forbidden",
            message: "Recordings are for admins only.",
          });
        const body = await req.json().catch(() => ({}));
        return link(req, body?.uniqueid);
      }),
    ),
  );
});
