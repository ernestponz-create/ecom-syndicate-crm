// missionctrl-intake — MissionCtrl funnel webhook.
// Accepts webinar registrations, dashboard signups, and stage updates.
// When a requested webinar_session_id is full, cancelled, or past, automatically assigns
// the registrant to the next open session instead of failing, and triggers the confirmation email.
import { supabaseAdmin } from "../_shared/supabaseAdmin.ts";
import { acceptedAdTags } from "./adTags.ts";
import { parseWebinarSessionId } from "./webinarSession.ts";
import { registrationCap } from "../missionctrl-webinars/listUpcoming.ts";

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
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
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
        // eslint-disable-next-line no-control-regex -- strip C0 controls from webhook strings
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
    ) {
      e = siteEvent;
    }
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
  if (clean(b.website, 200)) return json(200, { ok: true });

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
  const tags = acceptedAdTags(candidates);

  const designatedTest =
    event === "webinar_registered" &&
    email === "qk8ek9bb+mctest@mail.grokbot.com";
  const requestedTest = b.is_test === true;
  const silentTest = requestedTest || designatedTest;
  if (requestedTest) {
    const secret = Deno.env.get("MISSIONCTRL_WEBHOOK_SECRET") ?? "";
    if (!secret || req.headers.get("x-missionctrl-secret") !== secret)
      return json(401, { ok: false, error: "Unauthorized" });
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

  if (event === "webinar_registered") {
    const contactId = Number((data as Record<string, unknown>)?.contact_id);
    const regId = await recordWebinarSession({
      sessionId: parseWebinarSessionId(b.webinar_session_id),
      contactId: Number.isFinite(contactId) ? contactId : null,
      name: String(p.name || `${p.first_name} ${p.last_name}`).trim(),
      email,
      isTest: silentTest,
    });
    if (regId) {
      // Trigger confirmation email immediately (respects real_reminders_enabled flag inside reminders fn)
      const cronSecret = Deno.env.get("WEBINAR_CRON_SECRET") ?? "";
      const supaUrl = Deno.env.get("SUPABASE_URL") ?? "";
      if (cronSecret && supaUrl) {
        await fetch(`${supaUrl}/functions/v1/missionctrl-webinar-reminders`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-cron-secret": cronSecret,
          },
          body: JSON.stringify({
            registration_id: regId,
            force_types: ["confirmation"],
          }),
        }).catch((e) =>
          console.error("confirmation trigger failed", String(e)),
        );
      }
    }
  }

  if (event === "webinar_attended") {
    const contactId = Number((data as Record<string, unknown>)?.contact_id);
    await markAutoJoined({
      contactId: Number.isFinite(contactId) ? contactId : null,
      email,
    });
  }

  return json(200, {
    ok: true,
    created: Boolean((data as Record<string, unknown>)?.created),
  });
});

async function markAutoJoined(opts: {
  contactId: number | null;
  email: string;
}) {
  try {
    const nowMs = Date.now();
    const { data: sessions } = await supabaseAdmin
      .from("missionctrl_webinar_sessions")
      .select("id, starts_at, duration_minutes")
      .is("cancelled_at", null)
      .gte("starts_at", new Date(nowMs - 4 * 3600_000).toISOString())
      .lte("starts_at", new Date(nowMs + 90 * 60_000).toISOString());
    const activeIds = (sessions ?? [])
      .filter((s: any) => {
        const st = new Date(s.starts_at).getTime();
        const en = st + s.duration_minutes * 60_000;
        return nowMs >= st - 60 * 60_000 && nowMs <= en + 60 * 60_000;
      })
      .map((s: any) => s.id);
    if (activeIds.length === 0) return;

    const nowIso = new Date().toISOString();
    const { data: regs } = await supabaseAdmin
      .from("missionctrl_webinar_registrations")
      .select("id, contact_id, registrant_email, manual_override")
      .in("session_id", activeIds);

    for (const r of regs ?? []) {
      const emailMatch =
        opts.email &&
        String(r.registrant_email || "")
          .trim()
          .toLowerCase() === opts.email;
      const idMatch = opts.contactId && r.contact_id === opts.contactId;
      if (!emailMatch && !idMatch) continue;
      const patch: Record<string, unknown> = { auto_joined_at: nowIso };
      if (!r.manual_override) patch.attended = true;
      await supabaseAdmin
        .from("missionctrl_webinar_registrations")
        .update(patch)
        .eq("id", r.id);
    }
  } catch (e) {
    console.error("markAutoJoined failed", String(e));
  }
}

async function pickOpenSessionId(
  requestedId: string | null,
  isTest: boolean,
): Promise<string | null> {
  const nowIso = new Date().toISOString();
  const { data: upcoming, error } = await supabaseAdmin
    .from("missionctrl_webinar_sessions")
    .select(
      "id, starts_at, max_attendees, registration_cap_multiplier, cancelled_at",
    )
    .is("cancelled_at", null)
    .gt("starts_at", nowIso)
    .order("starts_at", { ascending: true })
    .limit(25);
  if (error || !upcoming || upcoming.length === 0) return null;

  const ids = upcoming.map((s: any) => s.id);
  const { data: regs } = await supabaseAdmin
    .from("missionctrl_webinar_registrations")
    .select("session_id")
    .in("session_id", ids)
    .eq("is_test", false);
  const counts: Record<string, number> = {};
  for (const r of regs ?? []) {
    const sid = String((r as any).session_id);
    counts[sid] = (counts[sid] ?? 0) + 1;
  }

  const isOpen = (s: any) => {
    if (isTest) return true; // test registrations don't consume capacity
    const cap = registrationCap(s.max_attendees, s.registration_cap_multiplier);
    return (counts[s.id] ?? 0) < cap;
  };

  if (requestedId) {
    const reqSession = upcoming.find((s: any) => s.id === requestedId);
    if (reqSession && isOpen(reqSession)) return reqSession.id;
  }
  const nextOpen = upcoming.find((s: any) => isOpen(s));
  return nextOpen ? nextOpen.id : null;
}

async function recordWebinarSession(opts: {
  sessionId: string | null;
  contactId: number | null;
  name: string;
  email: string;
  isTest: boolean;
}): Promise<number | null> {
  if (!opts.contactId) return null;
  try {
    const targetSessionId = await pickOpenSessionId(
      opts.sessionId,
      opts.isTest,
    );
    if (!targetSessionId) return null;

    const { data: existing } = await supabaseAdmin
      .from("missionctrl_webinar_registrations")
      .select("id")
      .eq("session_id", targetSessionId)
      .eq("contact_id", opts.contactId)
      .maybeSingle();
    if (existing) return existing.id as number;

    const { data: inserted, error } = await supabaseAdmin
      .from("missionctrl_webinar_registrations")
      .insert({
        session_id: targetSessionId,
        contact_id: opts.contactId,
        registrant_name: opts.name || null,
        registrant_email: opts.email || null,
        is_test: opts.isTest,
      })
      .select("id")
      .single();
    if (error) {
      console.error("webinar session record failed", error.message);
      return null;
    }
    return (inserted?.id as number) ?? null;
  } catch (e) {
    console.error("webinar session record failed", String(e));
    return null;
  }
}
