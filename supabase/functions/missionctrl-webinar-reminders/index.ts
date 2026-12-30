// Automated MissionCtrl webinar email reminders + confirmed-no-show replay emails.
// Email-only (sent from MissionCtrl <team@ecomsyndicatehq.com> via Resend).
// Called by pg_cron (every 5 min) or directly by missionctrl-intake on new registration.
// Auth: header x-cron-secret must match WEBINAR_CRON_SECRET.
//
// Approval gate:
//   public.missionctrl_webinar_settings.real_reminders_enabled (default FALSE)
//   While FALSE, real leads (is_test = false) NEVER receive emails.
//   Designated test registrations (is_test = true, qk8ek9bb+mctest@mail.grokbot.com)
//   can still be tested end-to-end.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";

const JOIN_URL = "https://meet.missionctrl.pro/missionctrl-webinar";
const BRAND_NAME = "MissionCtrl";
const FROM_EMAIL = "team@ecomsyndicatehq.com";
const ALERT_EMAIL = "gavriel@ecomsyndicatehq.com";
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

function formatWhen(startsAtIso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(startsAtIso));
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

const FONT = "Arial, Helvetica, sans-serif";
const TEXT_STYLE = `font-family:${FONT};font-size:16px;line-height:1.6;color:#222222;overflow-wrap:break-word;word-wrap:break-word;`;
const LINK_STYLE = "color:#1a5fb4;text-decoration:underline;overflow-wrap:anywhere;word-break:break-all;";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function emailRow(inner: string, bottom = 16): string {
  return `<tr><td align="left" style="padding:0 0 ${bottom}px 0;text-align:left;${TEXT_STYLE}">${inner}</td></tr>`;
}

function emailBox(inner: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;"><tr><td bgcolor="#f5f5f3" style="padding:16px 18px;background-color:#f5f5f3;border-radius:6px;${TEXT_STYLE}">${inner}</td></tr></table>`;
}

function emailButton(label: string, url: string): string {
  const safeUrl = /^https?:\/\//i.test(url) ? escapeHtml(url) : "";
  const fallback = safeUrl
    ? `<a href="${safeUrl}" style="${LINK_STYLE}">${escapeHtml(url)}</a>`
    : escapeHtml(url);
  const button = safeUrl
    ? `<tr><td align="left" style="padding:0 0 10px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-spacing:0;"><tr><td bgcolor="#222222" style="background-color:#222222;border-radius:6px;padding:12px 24px;text-align:center;mso-padding-alt:12px 24px;"><a href="${safeUrl}" style="display:inline-block;font-family:${FONT};font-size:16px;line-height:24px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a></td></tr></table></td></tr>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">${button}<tr><td align="left" style="padding:0;text-align:left;font-family:${FONT};font-size:14px;line-height:1.6;color:#555555;overflow-wrap:anywhere;word-break:break-all;">${fallback}</td></tr></table>`;
}

function renderWebinarHtml(type: EmailType, subject: string, text: string, replayUrl: string): string {
  const blocks = text.split("\n\n");
  const content = blocks.map((block, index) => {
    if (index === blocks.length - 1 && block === BRAND_NAME) {
      return `<tr><td align="left" style="padding:16px 0 0 0;text-align:left;${TEXT_STYLE}">${escapeHtml(block)}</td></tr>`;
    }

    if (type === "confirmation" && block.startsWith("When: ")) {
      const lines = block.split("\n");
      const details = lines.slice(0, 2).map((line) => {
        const colon = line.indexOf(":");
        return `<p style="margin:0 0 8px 0;padding:0;${TEXT_STYLE}"><strong>${escapeHtml(line.slice(0, colon + 1))}</strong> ${escapeHtml(line.slice(colon + 2))}</p>`;
      }).join("");
      const url = (lines[2] || "").replace(/^Join: /, "");
      return emailRow(emailBox(
        details +
        `<p style="margin:0 0 10px 0;padding:16px 0 0 0;${TEXT_STYLE}"><strong>Join:</strong></p>` +
        emailButton("Join the webinar", url),
      ), 20);
    }

    if ((type === "24h" || type === "1h") && block.startsWith("Join: ")) {
      return emailRow(emailButton("Join the webinar", block.slice("Join: ".length)), 20);
    }
    if (type === "start" && block.startsWith("Join here: ")) {
      return emailRow(emailButton("Join here", block.slice("Join here: ".length)), 20);
    }
    if (type === "replay" && index === 2 && block === replayUrl) {
      return emailRow(emailButton("Watch the replay", replayUrl), 20);
    }
    if (type === "24h" && block.startsWith("If a product sells for $60")) {
      const lines = block.split("\n");
      return emailRow(emailBox(lines.map((line, i) =>
        `<p style="margin:0 0 ${i === lines.length - 1 ? 0 : 8}px 0;padding:0;${TEXT_STYLE}">${escapeHtml(line)}</p>`
      ).join("")));
    }

    const html = block.split("\n").map(escapeHtml).join("<br>");
    return emailRow(`<p style="margin:0;padding:0;${TEXT_STYLE}">${html}</p>`);
  }).join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;border-collapse:collapse;background-color:#ffffff;">
<tr><td align="center" style="padding:32px 20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" align="center" style="width:100%;max-width:560px;margin:0 auto;border-collapse:collapse;">
<tr><td align="left" style="padding:0;text-align:left;${TEXT_STYLE}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">
${content}
</table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

type EmailType = "confirmation" | "24h" | "1h" | "start" | "replay";

function buildEmail(
  type: EmailType,
  firstName: string,
  session: { id: string; starts_at: string; timezone: string; duration_minutes: number },
  replayUrl: string,
): { subject: string; text: string; icsBase64?: string } {
  const full = formatWhen(session.starts_at, session.timezone);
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
        "We'll work through how to calculate your store's real break-even point, how to mark your weekly numbers green, yellow, or red, and how to decide which number to fix first.",
        "",
        "Bring any questions you have about your own store.",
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
        "Here's a quick calculation you can try with one of your products.",
        "",
        "Take its selling price and subtract the cost of the product, shipping, and selling fees, before ad spend.",
        "",
        "Then divide the selling price by what's left.",
        "",
        "If a product sells for $60 and those costs are $25, you keep $35 before ads.\nYour break-even ROAS is 60 divided by 35, or about 1.71x.",
        "",
        "At tomorrow's session, we'll use this and a few other numbers to work out which problem in your store to fix first.",
        "",
        `Join: ${JOIN_URL}`,
        "",
        BRAND_NAME,
      ].join("\n"),
    };
  }

  if (type === "1h") {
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

  if (type === "start") {
    return {
      subject: "The KPI webinar is starting now",
      text: [
        greet,
        "",
        "The live MissionCtrl KPI webinar is starting now.",
        "",
        `Join here: ${JOIN_URL}`,
        "",
        "If you land in the waiting room, the host will let you in.",
        "",
        BRAND_NAME,
      ].join("\n"),
    };
  }

  // replay (confirmed no-shows only)
  return {
    subject: "Missed it? Watch the KPI webinar replay",
    text: [
      greet,
      "",
      "Missed today's live KPI webinar? You can watch the full replay here:",
      "",
      replayUrl,
      "",
      "It walks through how to calculate your store's real break-even point, score your weekly numbers green/yellow/red, and decide which number to fix first.",
      "",
      BRAND_NAME,
    ].join("\n"),
  };
}

async function sendEmailResend(opts: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  icsBase64?: string;
  idempotencyKey?: string;
  fromName?: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY missing" };
  const body: Record<string, unknown> = {
    from: `${opts.fromName || BRAND_NAME} <${FROM_EMAIL}>`,
    to: [opts.to],
    subject: opts.subject,
    text: opts.text,
  };
  if (opts.html) body.html = opts.html;
  if (opts.icsBase64) {
    body.attachments = [
      {
        filename: "missionctrl-kpi-webinar.ics",
        content: opts.icsBase64,
        content_type: "text/calendar; method=PUBLISH",
      },
    ];
  }
  const headers: Record<string, string> = {
    Authorization: "Bearer " + apiKey,
    "Content-Type": "application/json",
  };
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: String(payload?.message || payload?.error || `HTTP ${res.status}`) };
  }
  return { ok: true, id: String(payload?.id ?? "") };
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
    .select("real_reminders_enabled, replay_video_url")
    .eq("id", 1)
    .maybeSingle();

  const realEnabled = Boolean(settings?.real_reminders_enabled);
  const replayUrl = String(settings?.replay_video_url || "").trim();
  const nowMs = Date.now();

  let sessionQuery = db
    .from("missionctrl_webinar_sessions")
    .select("id, starts_at, timezone, duration_minutes, cancelled_at, attendance_finalized_at, finalize_reminder_sent_at")
    .is("cancelled_at", null);
  if (onlySessionId) {
    sessionQuery = sessionQuery.eq("id", onlySessionId);
  } else if (!onlyRegId) {
    sessionQuery = sessionQuery.gt("starts_at", new Date(nowMs - 30 * 3600_000).toISOString());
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
    .select("id, session_id, contact_id, registrant_name, registrant_email, is_test, attended, created_at")
    .in("session_id", [...sessionMap.keys()]);
  if (onlyRegId) regQuery = regQuery.eq("id", onlyRegId);

  const { data: regs, error: regErr } = await regQuery;
  if (regErr) return json(500, { error: regErr.message });

  // Check for sessions > 3 hours past end with real registrants that haven't finalized attendance
  const finalizeReminders: string[] = [];
  if (!onlyRegId && !forceTypes) {
    for (const s of sessions) {
      if (s.cancelled_at || s.attendance_finalized_at || s.finalize_reminder_sent_at) continue;
      const endsMs = new Date(s.starts_at).getTime() + s.duration_minutes * 60_000;
      const msSinceEnd = nowMs - endsMs;
      if (msSinceEnd >= 3 * 3600_000 && msSinceEnd <= 24 * 3600_000) {
        const hasRealRegs = (regs ?? []).some((r: any) => r.session_id === s.id && !r.is_test);
        if (hasRealRegs) {
          const whenStr = formatWhen(s.starts_at, s.timezone);
          await sendEmailResend({
            to: ALERT_EMAIL,
            fromName: "MissionCtrl Ops",
            subject: "Reminder: finalize webinar attendance so no-show replays can go out",
            text: [
              `Attendance has not been finalized yet for the MissionCtrl webinar (${whenStr}).`,
              "",
              "No replay emails have been sent. Open the Webinars tab in the CRM, click Live attendance for this session, verify who attended, and click Finalize attendance.",
              "",
              "Confirmed no-shows will automatically receive the replay email about 1 hour after you finalize.",
            ].join("\n"),
          });
          await db
            .from("missionctrl_webinar_sessions")
            .update({ finalize_reminder_sent_at: new Date().toISOString() })
            .eq("id", s.id);
          finalizeReminders.push(s.id);
        }
      }
    }
  }

  const results: Record<string, unknown>[] = [];
  let skippedFlagOff = 0;

  for (const reg of regs ?? []) {
    const session = sessionMap.get(reg.session_id);
    if (!session || session.cancelled_at) continue;

    const startsMs = new Date(session.starts_at).getTime();
    const endsMs = startsMs + session.duration_minutes * 60_000;
    const regMs = new Date(reg.created_at).getTime();

    // Approval gate: never send to real leads while real_reminders_enabled is false
    if (!reg.is_test && !realEnabled) {
      skippedFlagOff++;
      continue;
    }

    let contact: any = null;
    if (reg.contact_id) {
      const { data } = await db
        .from("contacts")
        .select("id, first_name, email_jsonb")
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

    if (!email) continue;
    // Safety: test registrations may ONLY email the designated test inbox
    if (reg.is_test && email !== TEST_EMAIL) continue;

    const firstName = firstNameOf(reg.registrant_name, contact?.first_name);
    const msUntilStart = startsMs - nowMs;
    const due: EmailType[] = [];

    if (nowMs <= endsMs) {
      // 1. Confirmation email: right after registering
      if (!forceTypes || forceTypes.has("confirmation")) {
        due.push("confirmation");
      }
      // 2. 24h email: 23h15m..24h15m before start AND registered before starts_at - 24h
      const in24h =
        (msUntilStart <= 24.25 * 3600_000 && msUntilStart >= 23.25 * 3600_000 && regMs <= startsMs - 24 * 3600_000) ||
        Boolean(forceTypes?.has("24h"));
      if (in24h) due.push("24h");

      // 3. 1h email: 45m..65m before start AND registered before starts_at - 55m
      const in1h =
        (msUntilStart <= 65 * 60_000 && msUntilStart >= 45 * 60_000 && regMs <= startsMs - 55 * 60_000) ||
        Boolean(forceTypes?.has("1h"));
      if (in1h) due.push("1h");

      // 4. Start-time email: -10m..+5m around start
      const inStart =
        (msUntilStart <= 5 * 60_000 && msUntilStart >= -10 * 60_000) ||
        Boolean(forceTypes?.has("start"));
      if (inStart) due.push("start");
    }

    // 5. Replay email: ONLY after attendance_finalized_at + ~1 hour, ONLY to confirmed no-shows (attended === false),
    // ONLY when replay_video_url is set, NEVER to test sessions unless explicitly force_types includes 'replay'
    const finalizedMs = session.attendance_finalized_at
      ? new Date(session.attendance_finalized_at).getTime()
      : null;
    const inReplayWindow =
      Boolean(replayUrl) &&
      reg.attended === false &&
      ((!reg.is_test &&
        finalizedMs !== null &&
        nowMs - finalizedMs >= 55 * 60_000 &&
        nowMs - finalizedMs <= 24 * 3600_000) ||
        Boolean(forceTypes?.has("replay")));
    if (inReplayWindow) {
      due.push("replay");
    }

    for (const type of due) {
      // Check email unsubscribe before claiming
      if (reg.contact_id) {
        const { data: unsub } = await db.rpc("esy_is_unsubscribed", { p_contact_id: reg.contact_id });
        if (unsub === true) {
          await db.from("missionctrl_webinar_reminders").upsert(
            {
              session_id: session.id,
              registration_id: reg.id,
              contact_id: reg.contact_id,
              reminder_type: type,
              channel: "email",
              recipient: email,
              status: "skipped",
              error: "unsubscribed",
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
          reminder_type: type,
          channel: "email",
          recipient: email,
          status: "sending",
          is_test: Boolean(reg.is_test),
        })
        .select("id")
        .single();
      if (claimErr || !claim) continue;

      const msg = buildEmail(type, firstName, session, replayUrl);
      if (forceDryRun) {
        await db
          .from("missionctrl_webinar_reminders")
          .update({ status: "dry_run", sent_at: new Date().toISOString() })
          .eq("id", claim.id);
        results.push({ reg_id: reg.id, type, status: "dry_run", to: email, subject: msg.subject });
      } else {
        const sent = await sendEmailResend({
          to: email,
          subject: msg.subject,
          text: msg.text,
          html: renderWebinarHtml(type, msg.subject, msg.text, replayUrl),
          icsBase64: msg.icsBase64,
          idempotencyKey: `mc-webinar-${reg.id}-${type}-email`,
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
        results.push({ reg_id: reg.id, type, status: sent.ok ? "sent" : "failed", to: email, id: sent.id, error: sent.error });
      }
    }
  }

  return json(200, {
    ok: true,
    real_reminders_enabled: realEnabled,
    skipped_real_flag_off: skippedFlagOff,
    finalize_reminders_sent: finalizeReminders,
    processed: results.length,
    results,
  });
});
