// Read-only do-not-call list for the FreePBX DNC hard block (9 Dec 2026).
//
// GET, header x-pbx-dnc-secret: <PBX_DNC_SECRET>  (checked in constant time, like cdr-ingest's x-cdr-secret)
// verify_jwt = false (same as cdr-ingest).
// 200: { ok: true, generated_at, count, numbers: [{ contact_id, e164, status: "dnc" }] }
//      count = usable E.164 entries. A dnc lead with no usable number is returned with e164: null.
// 401 unauthorised, 405 not GET, 500 { ok: false }.
// Returns nothing else: no names, emails or other lead fields. Never writes.
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { buildList, type DncRow } from "./normalize.ts";

const SECRET = Deno.env.get("PBX_DNC_SECRET") ?? "";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

const timingSafeEqual = (a: string, b: string) => {
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

Deno.serve(async (req) => {
  if (req.method !== "GET")
    return json(405, { ok: false, error: "method not allowed" });
  if (
    !SECRET ||
    !timingSafeEqual(req.headers.get("x-pbx-dnc-secret") ?? "", SECRET)
  ) {
    return json(401, { ok: false, error: "unauthorized" });
  }
  const { data, error } = await db
    .from("contacts")
    .select("id,status,phone_jsonb")
    .eq("status", "dnc")
    .order("id");
  if (error) return json(500, { ok: false, error: "query failed" });
  const numbers = buildList((data ?? []) as DncRow[]);
  return json(200, {
    ok: true,
    generated_at: new Date().toISOString(),
    count: numbers.filter((n) => n.e164 !== null).length,
    numbers,
  });
});
