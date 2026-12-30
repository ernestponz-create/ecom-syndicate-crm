// missionctrl-intake — DRAFT, NOT DEPLOYED.
// One webhook endpoint for the MissionCtrl funnel. Set as LEAD_WEBHOOK_URL on the
// Vercel project "missionctrl":
//   https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/missionctrl-intake
//
// Accepts:
//  - POST /api/leads forward from missionctrl.pro "/" (source "kpi_funnel",
//    first_name/email/phone/store_url + utm_* + fbclid + gclid)  -> dashboard_signed_up
//  - future /webinar registration (event "webinar_registered" + persona fields)
//  - stage updates from webinar platform / team / checkout webhooks:
//    webinar_attended, breakaway_joined, webinar_no_show, attended_no_signup,
//    purchase_27, purchase_300, purchase_10k, rerouted_to_eshq, update
// Stage updates may identify the person by email and/or phone.
//
// All writes go through public.missionctrl_upsert (atomic, dedupes by email then phone).
// Does NOT call lead-intake: that would add HQ journey tags, a note and a
// "Call new lead" task on every submission, and it rejects the "first_name" payload.
import { supabaseAdmin } from "../_shared/supabaseAdmin.ts";
import { parseWebinarSessionId } from "./webinarSession.ts";

const EVENTS = new Set([
  "webinar_registered",
  "webinar_attended",
  "breakaway_joined",
  "dashboard_signed_up",
  "webinar_no_show",
  "attended_no_signup",
  "purchase_27",
  "purchase_300",
  "purchase_10k",
  "rerouted_to_eshq",
  "update",
  "tripwire_27_declined",
  "sop_300_declined",
]);
const TIERS = new Set([
  "none_registered",
  "free",
  "27_module",
  "300_sops",
  "10k_client",
]);
const READINESS = new Set([
  "10k_qualified",
  "nurture",
  "self_serve_only",
  "booked",
  "no_show",
]);
const AD_TAGS = new Set([
  "existing_plateau_red_number",
  "existing_break_even_roas",
  "existing_owner_bottleneck_clarity",
]);
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Stage updates that do not come from the website form must carry this secret
// (header x-missionctrl-secret). Website forwards are server-to-server too, but the
// site cannot add headers today, so form events are accepted without it and are
// limited to the two form events below.
const FORM_EVENTS = new Set([
  "dashboard_signed_up",
  "webinar_registered",
  "rerouted_to_eshq",
  "tripwire_27_declined",
  "sop_300_declined",
]);

const clean = (v: unknown, max = 255) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, max)
    : typeof v === "number" || typeof v === "boolean"
      ? String(v)
      : "";

function yn(v: unknown): string {
  const s = clean(v, 20).toLowerCase();
  if (["yes", "y", "true", "1", "plateaued_yes"].includes(s)) return "yes";
  if (["no", "n", "false", "0", "plateaued_no"].includes(s)) return "no";
  return "";
}

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

function inferEvent(b: Record<string, unknown>): string {
  let e = clean(b.event ?? b.stage, 40).toLowerCase();
  if (b.event == null && b.stage == null) {
    const siteEvent = clean(b.event_type, 40).toLowerCase();
    if (
      [
        "webinar_registered",
        "dashboard_signed_up",
        "rerouted_to_hq",
        "tripwire_27_declined",
        "sop_300_declined",
      ].includes(siteEvent)
    )
      e = siteEvent;
  }
  if (e === "rerouted_to_hq") return "rerouted_to_eshq";
  if (e) return e;
  const src = clean(b.source ?? b.source_page, 60).toLowerCase();
  if (src === "kpi_funnel" || src === "missionctrl_dashboard")
    return "dashboard_signed_up";
  if (src.includes("webinar")) return "webinar_registered";
  return "";
}

Deno.serve(async (req) => {
  if (req.method !== "POST")
    return json(405, { ok: false, error: "Method not allowed" });
  if (Number(req.headers.get("content-length") ?? "0") > 20_000)
    return json(413, { ok: false, error: "Payload too large" });

  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return json(400, { ok: false, error: "Invalid JSON" });
  }
  if (!b || typeof b !== "object" || Array.isArray(b))
    return json(400, { ok: false, error: "Invalid JSON" });

  if (clean(b.website, 200)) return json(200, { ok: true }); // honeypot

  const event = inferEvent(b);
  if (!EVENTS.has(event))
    return json(422, { ok: false, error: "Unknown or missing event" });

  if (!FORM_EVENTS.has(event)) {
    const secret = Deno.env.get("MISSIONCTRL_WEBHOOK_SECRET") ?? "";
    if (!secret || req.headers.get("x-missionctrl-secret") !== secret) {
      return json(401, { ok: false, error: "Unauthorized" });
    }
  }

  const email = clean(b.email, 200).toLowerCase();
  const phone = clean(b.phone ?? b.phone_number, 40).replace(/^p:/i, "");
  const phoneDigits = phone.replace(/\D/g, "").length;
  if (email && !EMAIL_RE.test(email))
    return json(422, { ok: false, error: "Invalid email" });
  const isForm =
    FORM_EVENTS.has(event) &&
    !["rerouted_to_eshq", "tripwire_27_declined", "sop_300_declined"].includes(
      event,
    );
  if (isForm && (!email || phoneDigits < 7))
    return json(422, { ok: false, error: "Email and phone required" });
  if (!email && phoneDigits < 7) {
    if (
      (event === "rerouted_to_eshq" && b.source === "missionctrl_webinar") ||
      clean(b.event ?? b.stage ?? b.event_type, 40).toLowerCase() ===
        "rerouted_to_hq" ||
      event === "tripwire_27_declined" ||
      event === "sop_300_declined"
    ) {
      return json(200, { ok: true, created: false, ignored: true });
    }
    return json(422, { ok: false, error: "Email or phone required" });
  }

  const nested =
    b.utms && typeof b.utms === "object" && !Array.isArray(b.utms)
      ? (b.utms as Record<string, unknown>)
      : {};
  const attr = (key: string, max = 255) =>
    clean(b[key], max) || clean(nested[key], max);
  const candidates = [
    attr("utm_term"),
    b.tag,
    b.persona_tag,
    b.persona,
    ...(Array.isArray(b.tags) ? b.tags.slice(0, 30) : [b.tags]),
  ].map((v) => clean(v, 120));
  const tags = [...new Set(candidates.filter((v) => AD_TAGS.has(v)))];

  // The live webinar form cannot send a secret. Treat only this exact test
  // identity as a silent test registration.
  const designatedTest =
    event === "webinar_registered" &&
    email === "qk8ek9bb+mctest@mail.grokbot.com";
  // Only an authenticated caller can otherwise request a silent test registration.
  const requestedTest = b.is_test === true;
  const silentTest = requestedTest || designatedTest;
  if (requestedTest) {
    const secret = Deno.env.get("MISSIONCTRL_WEBHOOK_SECRET") ?? "";
    if (!secret || req.headers.get("x-missionctrl-secret") !== secret) {
      return json(401, { ok: false, error: "Unauthorized" });
    }
    if (event !== "webinar_registered" || !email.endsWith("@example.com")) {
      return json(422, {
        ok: false,
        error: "Test registration requires an example.com email",
      });
    }
  }

  const tier = clean(b.highest_tier_bought, 20);
  const readiness = clean(b.upgrade_readiness, 20);
  const p: Record<string, string | string[] | boolean> = {
    event,
    email,
    phone: phoneDigits >= 7 ? phone : "",
    name: clean(b.name ?? b.full_name, 120),
    first_name: clean(b.first_name ?? b.firstName, 80),
    last_name: clean(b.last_name ?? b.lastName, 80),
    store_url: clean(b.store_url ?? b.storeUrl, 300),
    persona: clean(b.persona ?? b.persona_tag, 80),
    plateaued: yn(b.plateaued),
    bottleneck: clean(b.bottleneck, 60)
      .toLowerCase()
      .replace(/^bottleneck_/, ""),
    angle: clean(b.angle, 120),
    revenue_band: clean(b.revenue_band, 60),
    ad_spend_band: clean(b.ad_spend_band, 60),
    sells_online: yn(b.sells_online ?? b.currently_sells),
    self_serve_intent: clean(b.self_serve_intent, 40),
    rerouted_from: clean(b.rerouted_from, 60),
    highest_tier_bought: TIERS.has(tier) ? tier : "",
    upgrade_readiness: READINESS.has(readiness) ? readiness : "",
    utm_source: attr("utm_source"),
    utm_medium: attr("utm_medium"),
    utm_campaign: attr("utm_campaign"),
    utm_content: attr("utm_content"),
    utm_term: attr("utm_term"),
    fbclid: attr("fbclid", 500),
    gclid: attr("gclid", 500),
    tags,
    event_id: clean(b.event_id, 80),
    ...(silentTest ? { is_test: true } : {}),
  };

  const { data, error } = await supabaseAdmin.rpc("missionctrl_upsert", { p });
  if (error) {
    console.error("missionctrl_upsert failed", error.message);
    return json(500, { ok: false, error: "Server error" });
  }
  // Optional session link. Unknown/invalid ids must never fail the registration.
  if (event === "webinar_registered") {
    const contactId = Number((data as Record<string, unknown>)?.contact_id);
    await recordWebinarSession({
      sessionId: parseWebinarSessionId(b.webinar_session_id),
      contactId: Number.isFinite(contactId) ? contactId : null,
      name: String(p.name || `${p.first_name} ${p.last_name}`).trim(),
      email,
      isTest: silentTest,
    });
  }
  // Don't echo contact ids to the public site.
  return json(200, {
    ok: true,
    created: Boolean((data as Record<string, unknown>)?.created),
  });
});

async function recordWebinarSession(opts: {
  sessionId: string | null;
  contactId: number | null;
  name: string;
  email: string;
  isTest: boolean;
}) {
  if (!opts.sessionId || !opts.contactId) return;
  try {
    const { data: session, error: sessionError } = await supabaseAdmin
      .from("missionctrl_webinar_sessions")
      .select("id")
      .eq("id", opts.sessionId)
      .maybeSingle();
    if (sessionError || !session) return;
    const { data: existing } = await supabaseAdmin
      .from("missionctrl_webinar_registrations")
      .select("id")
      .eq("session_id", opts.sessionId)
      .eq("contact_id", opts.contactId)
      .maybeSingle();
    if (existing) return;
    const { error } = await supabaseAdmin
      .from("missionctrl_webinar_registrations")
      .insert({
        session_id: opts.sessionId,
        contact_id: opts.contactId,
        registrant_name: opts.name || null,
        registrant_email: opts.email || null,
        is_test: opts.isTest,
      });
    if (error) {
      console.error("webinar session record failed", error.message);
    }
  } catch (e) {
    console.error("webinar session record failed", String(e));
  }
}
