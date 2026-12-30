// Telnyx inbound SMS webhook — honors STOP / START opt-out keywords.
// verify_jwt must be false. Configure as webhook URL on Telnyx Messaging Profile.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]);
const START_WORDS = new Set(["START", "UNSTOP", "YES"]);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON" });
  }

  const eventType = String(payload?.data?.event_type ?? "");
  if (eventType !== "message.received") {
    return json(200, { ok: true, ignored: eventType || "unknown" });
  }

  const msg = payload?.data?.payload ?? {};
  const from = String(msg?.from?.phone_number ?? "").trim();
  const text = String(msg?.text ?? "").trim();
  const keyword = text.toUpperCase().replace(/[^A-Z]/g, "");

  if (!from) return json(200, { ok: true, ignored: "no_from" });

  if (STOP_WORDS.has(keyword)) {
    await db.from("missionctrl_sms_opt_outs").upsert(
      {
        phone_e164: from,
        opted_out_at: new Date().toISOString(),
        reason: keyword,
        raw_body: text.slice(0, 200),
      },
      { onConflict: "phone_e164" },
    );
    return json(200, { ok: true, action: "opted_out", phone: from });
  }

  if (START_WORDS.has(keyword)) {
    await db.from("missionctrl_sms_opt_outs").delete().eq("phone_e164", from);
    return json(200, { ok: true, action: "opted_in", phone: from });
  }

  return json(200, { ok: true, action: "none" });
});
