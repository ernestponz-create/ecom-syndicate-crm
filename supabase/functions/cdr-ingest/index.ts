// FreePBX call log (CDR) ingest for the call-result check (2026-12-02).
//
// POST, header x-cdr-secret: <CDR_INGEST_SECRET>. Body is either
//  - text/csv: the daily file from /var/spool/phone-reports/cdr-YYYY-MM-DD.csv
//    (header: calldate,clid,src,dst,dcontext,channel,dstchannel,lastapp,lastdata,duration,
//     billsec,disposition,amaflags,accountcode,uniqueid,userfield,recordingfile,cnum,cnam,
//     outbound_cnum,outbound_cnam,did,linkedid,answered_ext), optional ?covered_until=ISO&source=name
//  - application/json: { rows: [{...same columns...}], covered_until?: ISO, source?: string }
// Upserts public.pbx_calls (admin-only table) and moves pbx_sync_state.covered_until forward.
// covered_until = "every call before this time is in the table" (the export time).
// Only call metadata is stored: no audio, no recording file names.
// 3 Dec 2026: inbound extension comes from answered_ext; linkedid is stored on pbx_calls.
import { parse } from "jsr:@std/csv@1.0.6";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { toPbxCall } from "./toPbxCall.ts";

const SECRET = Deno.env.get("CDR_INGEST_SECRET") ?? "";
const MAX_ROWS = 20000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const timingSafeEqual = (a: string, b: string) => {
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  if (
    !SECRET ||
    !timingSafeEqual(req.headers.get("x-cdr-secret") ?? "", SECRET)
  ) {
    return json(401, { error: "unauthorized" });
  }
  const url = new URL(req.url);
  let rows: Row[] = [];
  let coveredUntil: string | null = url.searchParams.get("covered_until");
  let source = url.searchParams.get("source") ?? "csv";
  try {
    const ct = req.headers.get("content-type") ?? "";
    if (ct.includes("json")) {
      const body = await req.json();
      rows = Array.isArray(body.rows) ? body.rows : [];
      coveredUntil = body.covered_until ?? coveredUntil;
      source = body.source ?? source;
    } else {
      const text = await req.text();
      rows = parse(text, { skipFirstRow: true }) as Row[];
    }
  } catch (e) {
    return json(400, {
      error: "could not read body",
      detail: String(e).slice(0, 200),
    });
  }
  if (rows.length > MAX_ROWS) return json(413, { error: "too many rows" });

  const byKey = new Map<string, ReturnType<typeof toPbxCall>>();
  for (const r of rows) {
    const c = toPbxCall(r);
    if (c) byKey.set(c.cdr_key, c);
  }
  const calls = [...byKey.values()];
  for (let i = 0; i < calls.length; i += 500) {
    const { error } = await db
      .from("pbx_calls")
      .upsert(calls.slice(i, i + 500), { onConflict: "cdr_key" });
    if (error) {
      console.error("upsert failed", error.message);
      return json(500, { error: "upsert failed" });
    }
  }

  const maxStarted = calls.reduce<string | null>(
    (m, c) => (c && (!m || c.started_at > m) ? c.started_at : m),
    null,
  );
  let covered = coveredUntil
    ? new Date(coveredUntil)
    : maxStarted
      ? new Date(maxStarted)
      : null;
  if (
    covered &&
    (isNaN(covered.getTime()) || covered.getTime() > Date.now() + 60_000)
  ) {
    covered = new Date();
  }
  const { data: st } = await db
    .from("pbx_sync_state")
    .select("covered_until")
    .eq("id", 1)
    .single();
  const prev = st?.covered_until ? new Date(st.covered_until) : null;
  const next =
    covered && (!prev || covered > prev)
      ? covered.toISOString()
      : (prev?.toISOString() ?? null);
  const { error: stErr } = await db
    .from("pbx_sync_state")
    .update({
      covered_until: next,
      last_synced_at: new Date().toISOString(),
      last_rows: calls.length,
      last_source: source.slice(0, 60),
    })
    .eq("id", 1);
  if (stErr) console.error("sync state update failed", stErr.message);

  // eslint-disable-next-line no-console -- success summary for the function log
  console.log(
    JSON.stringify({
      rows: rows.length,
      upserted: calls.length,
      covered_until: next,
      source,
    }),
  );
  return json(200, {
    rows: rows.length,
    upserted: calls.length,
    covered_until: next,
  });
});
