// Automated MissionCtrl webinar email + SMS reminders.
// Called by pg_cron (every 5 min) or directly by missionctrl-intake on new registration.
// Auth: header x-cron-secret must match WEBINAR_CRON_SECRET.
//
// Approval gate:
//   public.missionctrl_webinar_settings.real_reminders_enabled (default FALSE)
//   While FALSE, real leads (is_test = false) NEVER receive emails or SMS.
//   Designated test registrations (is_test = true, qk8ek9bb+mctest@mail.grokbot.com)
//   can still be tested end-to-end.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";

const JOIN_URL = "https://meet.missionctrl.pro/missionctrl-webinar";
const BRAND_NAME = "MissionCtrl";
const FROM_EMAIL = "team@ecomsyndicatehq.com";
const TEST_EMAIL = "qk8ek9bb+mctest@mail.grokbot.com";
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const safeEq = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

function firstNameOf(name?: string | null, contactFirst?: string | null): string {
  const raw = (contactFirst || name || "").trim();
  if (!raw) return "";
  return raw.split(/\s+/)[0].replace(/[^A-Za-z0-9'-]/g, "").slice(0, 40);
}

function greeting(firstName: string): string {
  return firstName ? `Hey ${firstName},` : "Hey there,";
}

function formatWhen(startsAtIso: string, timeZone: string): { full: string; shortTime: string } {
  const d = new Date(startsAtIso);
  const full = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(d);
  const shortTime = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(d);
  return { full, shortTime };
}

function normalizePhoneE164(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  if (trimmed.startsWith("+") && digits.length >= 10 && digits.length <= 15) {
    return "+" + digits;
  }
  if (digits.length === 10) return "+1" + digits;
  if (digits.length === 11 && digits.startsWith("1")) return "+" + digits;
  if (digits.length >= 10 && digits.length <= 15) return "+" + digits;
  return "";
}

function formatIcsUtc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function buildIcs(session: { id: string; starts_at: string; duration_minutes: number }): string {
  const start = new Date(session.starts_at);
  const end = new Date(start.getTime() + session.duration_minutes * 60_000);
  const now = new Date();
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MissionCtrl//KPI Webinar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:missionctrl-webinar-${session.id}@missionctrl.pro`,
    `DTSTAMP:${formatIcsUtc(now)}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    "SUMMARY:The Best KPIs Every Store Owner Needs to Track",
    `LOCATION:${JOIN_URL}`,
    `DESCRIPTION:Join live: ${JOIN_URL}\nWe'll cover how to calculate your store's real break-even point\, mark your weekly numbers green/yellow/red\, and decide which number to fix first.`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

function buildEmail(
  type: "confirmation" | "24h" | "1h",
  firstName: string,
  session: { id: string; starts_at: string; timezone: string; duration_minutes: number },
): { subject: string; text: string; icsBase64?: string } {
  const { full } = formatWhen(session.starts_at, session.timezone);
  const greet = greeting(firstName);

  if (type === "confirmation") {
    const ics = buildIcs(session);
    const icsBase64 = btoa(unescape(encodeURIComponent(ics)));
    return {
      subject: "You're registered for the MissionCtrl KPI webinar",
      text: [
        greet,
        "",
        "Your seat is saved for The Best KPIs Every Store Owner Needs to Track.",
        "",
        `When: ${full}`,
        `Length: ${session.duration_minutes} minutes`,
        `Join: ${JOIN_URL}`,
        "",
        "Add the attached calendar invite to keep the time free.",
        "",
        "We'll work through how to calculate your store's real break-even point, how to mark your weekly numbers green, yellow, or red, and how to decide which number to fix first. Bring any questions you have about your own store.",
        "",
        BRAND_NAME,
      ].join("\n"),
      icsBase64,
    };
  }

  if (type === "24h") {
    return {
      subject: "Tomorrow: your store's real break-even point",
      text: [
        greet,
        "",
        `Our live KPI webinar is tomorrow, ${full}.`,
        "",
        "Here's a quick calculation you can try with one of your products. Take its selling price and subtract the cost of the product, shipping, and selling fees, before ad spend. Then divide the selling price by what's left. If a product sells for $60 and those costs are $25, you keep $35 before ads. Your break-even ROAS is 60 divided by 35, or about 1.71x.",
        "",
        "At tomorrow's session, we'll use this and a few other numbers to work out which problem in your store to fix first.",
        "",
        `Join: ${JOIN_URL}`,
        "",
        BRAND_NAME,
      ].join("\n"),
    };
  }

  return {
    subject: "The KPI webinar starts in one hour",
    text: [
      greet,
      "",
      `The KPI webinar starts in one hour, at ${full}.`,
      "",
      "If something in your store has been stuck lately, write it down before you join. You can ask about it during the questions after the session.",
      "",
      `Join: ${JOIN_URL}`,
      "",
      BRAND_NAME,
    ].join("\n"),
  };
}

function buildSms(
  type: "1h" | "start",
  firstName: string,
  session: { starts_at: string; timezone: string },
): string {
  const { shortTime } = formatWhen(session.starts_at, session.timezone);
  const namePart = firstName ? `Hey ${firstName}` : "Hey";
  if (type === "1h") {
    return `${namePart}, the MissionCtrl KPI webinar starts in 1 hour (${shortTime}). Join here: ${JOIN_URL} Reply STOP to opt out.`;
  }
  return `${namePart}, the MissionCtrl KPI webinar is starting now. Join live: ${JOIN_URL} Reply STOP to opt out.`;
}

async function sendEmailResend(opts: {
  to: string;
  subject: string;
  text: string;
  icsBase64?: string;
  idempotencyKey: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY missing" };
  const body: Record<string, unknown> = {
    from: `${BRAND_NAME} <${FROM_EMAIL}>`,
    to: [opts.to],
    subject: opts.subject,
    text: opts.text,
  };
  if (opts.icsBase64) {
    body.attachments = [
      {
        filename: "missionctrl-kpi-webinar.ics",
        content: opts.icsBase64,
        content_type: "text/calendar; method=PUBLISH",
      },
    ];
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
      "Idempotency-Key": opts.idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: String(payload?.message || payload?.error || `HTTP ${res.status}`) };
  }
  return { ok: true, id: String(payload?.id ?? "") };
}

async function sendSmsTelnyx(opts: {
  from: string;
  to: string;
  text: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const apiKey = Deno.env.get("TELNYX_API_KEY") ?? "";
  if (!apiKey) return { ok: false, error: "TELNYX_API_KEY missing" };
  const res = await fetch("https://api.telnyx.com/v2/messages", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: opts.from,
      to: opts.to,
      text: opts.text,
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = payload?.errors?.[0]?.detail || payload?.errors?.[0]?.title || `HTTP ${res.status}`;
    return { ok: false, error: String(detail) };
  }
  return { ok: true, id: String(payload?.data?.id ?? "") };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const expected = Deno.env.get("WEBINAR_CRON_SECRET") ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!expected || !safeEq(provided, expected)) {
    return json(401, { error: "Unauthorized" });
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const onlyRegId = typeof body.registration_id === "number" ? body.registration_id : null;
  const onlySessionId = typeof body.session_id === "string" ? body.session_id : null;
  const forceDryRun = body.dry_run === true;
  const forceTypes = Array.isArray(body.force_types) ? new Set(body.force_types.map(String)) : null;

  const { data: settings } = await db
    .from("missionctrl_webinar_settings")
    .select("real_reminders_enabled, sms_from_number")
    .eq("id", 1)
    .maybeSingle();

  const realEnabled = Boolean(settings?.real_reminders_enabled);
  const smsFrom = String(settings?.sms_from_number || "+13072187770");
  const nowMs = Date.now();

  let sessionQuery = db
    .from("missionctrl_webinar_sessions")
    .select("id, starts_at, timezone, duration_minutes, cancelled_at")
    .is("cancelled_at", null);
  if (onlySessionId) {
    sessionQuery = sessionQuery.eq("id", onlySessionId);
  } else if (!onlyRegId) {
    // Active window: sessions that haven't ended yet and start within 26h (or any future session for confirmations)
    sessionQuery = sessionQuery.gt("starts_at", new Date(nowMs - 2 * 3600_000).toISOString());
  }

  const { data: sessions, error: sessErr } = await sessionQuery;
  if (sessErr) return json(500, { error: sessErr.message });
  if (!sessions || sessions.length === 0) {
    return json(200, { ok: true, real_reminders_enabled: realEnabled, processed: 0, results: [] });
  }

  const sessionMap = new Map<string, any>();
  for (const s of sessions) sessionMap.set(s.id, s);

  let regQuery = db
    .from("missionctrl_webinar_registrations")
    .select("id, session_id, contact_id, registrant_name, registrant_email, is_test, created_at")
    .in("session_id", [...sessionMap.keys()]);
  if (onlyRegId) regQuery = regQuery.eq("id", onlyRegId);

  const { data: regs, error: regErr } = await regQuery;
  if (regErr) return json(500, { error: regErr.message });

  const results: Record<string, unknown>[] = [];
  let skippedFlagOff = 0;

  for (const reg of regs ?? []) {
    const session = sessionMap.get(reg.session_id);
    if (!session || session.cancelled_at) continue;

    const startsMs = new Date(session.starts_at).getTime();
    const endsMs = startsMs + session.duration_minutes * 60_000;
    const regMs = new Date(reg.created_at).getTime();
    if (nowMs > endsMs) continue; // session already ended

    // Approval gate: never send to real leads while real_reminders_enabled is false
    if (!reg.is_test && !realEnabled) {
      skippedFlagOff++;
      continue;
    }

    // Load contact details (first_name, email, phone)
    let contact: any = null;
    if (reg.contact_id) {
      const { data } = await db
        .from("contacts")
        .select("id, first_name, email_jsonb, phone_jsonb")
        .eq("id", reg.contact_id)
        .maybeSingle();
      contact = data;
    }

    const email = String(
      reg.registrant_email ||
        (contact?.email_jsonb ?? []).find((e: any) => EMAIL_RE.test(String(e?.email ?? "").trim()))?.email ||
        "",
    )
      .trim()
      .toLowerCase();

    // Safety: test registrations may ONLY email the designated test inbox
    if (reg.is_test && email !== TEST_EMAIL) {
      continue;
    }

    const phoneRaw = String((contact?.phone_jsonb ?? [])[0]?.number ?? "").trim();
    const phoneE164 = normalizePhoneE164(phoneRaw);
    const firstName = firstNameOf(reg.registrant_name, contact?.first_name);

    // Determine which reminders are due right now
    const msUntilStart = startsMs - nowMs;
    const due: Array<{ type: "confirmation" | "24h" | "1h" | "start"; channel: "email" | "sms" }> = [];

    // 1. Confirmation email: send immediately after registering (if before session ends)
    if (!forceTypes || forceTypes.has("confirmation")) {
      due.push({ type: "confirmation", channel: "email" });
    }
    // 2. 24h email: due when 23h15m..24h15m before start AND registered before starts_at - 24h
    const in24hWindow =
      (msUntilStart <= 24.25 * 3600_000 && msUntilStart >= 23.25 * 3600_000 && regMs <= startsMs - 24 * 3600_000) ||
      Boolean(forceTypes?.has("24h"));
    if (in24hWindow) {
      due.push({ type: "24h", channel: "email" });
    }
    // 3. 1h email + SMS: due when 45m..65m before start AND registered before starts_at - 55m
    const in1hWindow =
      (msUntilStart <= 65 * 60_000 && msUntilStart >= 45 * 60_000 && regMs <= startsMs - 55 * 60_000) ||
      Boolean(forceTypes?.has("1h"));
    if (in1hWindow) {
      due.push({ type: "1h", channel: "email" });
      due.push({ type: "1h", channel: "sms" });
    }
    // 4. Start SMS: due when -10m..+5m around start time
    const inStartWindow =
      (msUntilStart <= 5 * 60_000 && msUntilStart >= -10 * 60_000) ||
      Boolean(forceTypes?.has("start"));
    if (inStartWindow) {
      due.push({ type: "start", channel: "sms" });
    }

    for (const item of due) {
      const recipient = item.channel === "email" ? email : phoneE164;
      if (!recipient) continue;

      // Check email unsubscribe or SMS opt-out before claiming
      if (item.channel === "email" && reg.contact_id) {
        const { data: unsub } = await db.rpc("esy_is_unsubscribed", { p_contact_id: reg.contact_id });
        if (unsub === true) {
          await db
            .from("missionctrl_webinar_reminders")
            .upsert(
              {
                session_id: session.id,
                registration_id: reg.id,
                contact_id: reg.contact_id,
                reminder_type: item.type,
                channel: item.channel,
                recipient,
                status: "skipped",
                error: "unsubscribed",
                is_test: Boolean(reg.is_test),
              },
              { onConflict: "registration_id,reminder_type,channel", ignoreDuplicates: true },
            );
          continue;
        }
      }
      if (item.channel === "sms") {
        const { data: optedOut } = await db
          .from("missionctrl_sms_opt_outs")
          .select("phone_e164")
          .eq("phone_e164", recipient)
          .maybeSingle();
        if (optedOut) {
          await db
            .from("missionctrl_webinar_reminders")
            .upsert(
              {
                session_id: session.id,
                registration_id: reg.id,
                contact_id: reg.contact_id,
                reminder_type: item.type,
                channel: item.channel,
                recipient,
                status: "skipped",
                error: "sms_opted_out",
                is_test: Boolean(reg.is_test),
              },
              { onConflict: "registration_id,reminder_type,channel", ignoreDuplicates: true },
            );
          continue;
        }
      }

      // Idempotent claim: unique (registration_id, reminder_type, channel) prevents double-sends
      const { data: claim, error: claimErr } = await db
        .from("missionctrl_webinar_reminders")
        .insert({
          session_id: session.id,
          registration_id: reg.id,
          contact_id: reg.contact_id,
          reminder_type: item.type,
          channel: item.channel,
          recipient,
          status: "sending",
          is_test: Boolean(reg.is_test),
        })
        .select("id")
        .single();
      if (claimErr || !claim) continue; // already sent or claimed

      // For test registrations, SMS is always dry-run unless explicitly overridden by a verified team number
      const isSmsDryRun = forceDryRun || (item.channel === "sms" && Boolean(reg.is_test));

      if (item.channel === "email") {
        const msg = buildEmail(item.type as "confirmation" | "24h" | "1h", firstName, session);
        if (forceDryRun) {
          await db
            .from("missionctrl_webinar_reminders")
            .update({ status: "dry_run", sent_at: new Date().toISOString() })
            .eq("id", claim.id);
          results.push({ reg_id: reg.id, type: item.type, channel: "email", status: "dry_run", to: recipient, subject: msg.subject });
        } else {
          const sent = await sendEmailResend({
            to: recipient,
            subject: msg.subject,
            text: msg.text,
            icsBase64: msg.icsBase64,
            idempotencyKey: `mc-webinar-${reg.id}-${item.type}-email`,
          });
          await db
            .from("missionctrl_webinar_reminders")
            .update({
              status: sent.ok ? "sent" : "failed",
              provider_id: sent.id ?? null,
              error: sent.error ?? null,
              sent_at: sent.ok ? new Date().toISOString() : null,
            })
            .eq("id", claim.id);
          results.push({ reg_id: reg.id, type: item.type, channel: "email", status: sent.ok ? "sent" : "failed", to: recipient, id: sent.id, error: sent.error });
        }
      } else {
        const smsText = buildSms(item.type as "1h" | "start", firstName, session);
        if (isSmsDryRun) {
          await db
            .from("missionctrl_webinar_reminders")
            .update({ status: "dry_run", sent_at: new Date().toISOString() })
            .eq("id", claim.id);
          results.push({ reg_id: reg.id, type: item.type, channel: "sms", status: "dry_run", from: smsFrom, to: recipient, text: smsText });
        } else {
          const sent = await sendSmsTelnyx({ from: smsFrom, to: recipient, text: smsText });
          await db
            .from("missionctrl_webinar_reminders")
            .update({
              status: sent.ok ? "sent" : "failed",
              provider_id: sent.id ?? null,
              error: sent.error ?? null,
              sent_at: sent.ok ? new Date().toISOString() : null,
            })
            .eq("id", claim.id);
          results.push({ reg_id: reg.id, type: item.type, channel: "sms", status: sent.ok ? "sent" : "failed", from: smsFrom, to: recipient, id: sent.id, error: sent.error });
        }
      }
    }
  }

  return json(200, {
    ok: true,
    real_reminders_enabled: realEnabled,
    skipped_real_flag_off: skippedFlagOff,
    processed: results.length,
    results,
  });
});
