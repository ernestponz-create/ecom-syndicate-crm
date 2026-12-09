// Cold-lead re-engagement sequence sender (Dec 9 2026, approved by Ernest: "ok go live with these").
// Sends the next due step (Day 0/4/10/17/25 after the lead turned cold) for every active enrollment in
// public.email_sequence_enrollments, as multipart text + HTML through Resend, and logs each send in emails_sent
// and as a note on the lead (same as the lead-page Email button).
//
// Called by pg_cron (public.esy_cold_seq_kick, 10 AM America/New_York) with header x-cron-secret =
// COLD_SEQUENCE_CRON_SECRET. Body (all optional): { force?: boolean, enrollment_id?: number, limit?: number }
//   force: also run during the Shabbat lock (tests only). enrollment_id: only this enrollment (tests).
// Stop checks at send time: lead not cold any more, no valid email, unsubscribed, or replied since going cold.
// Daily cap: never more than DAILY_CAP emails a day across the whole CRM (Resend free plan: 100/day).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { mergeValues, missingFields, renderMerge } from "../_shared/emailMerge.ts";
import { outboundNoteText } from "../_shared/emailNotes.ts";

const DAILY_CAP = 90;
const TEAM_NAME = "The Ecom Syndicate Team";
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const safeEq = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

const HTML_ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESC[c]);

const randomToken = () => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
};

// Start of today in America/New_York, as an ISO instant.
const nyDayStartIso = () => {
  const now = new Date();
  const ny = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const offsetMs = now.getTime() - ny.getTime();
  ny.setHours(0, 0, 0, 0);
  return new Date(ny.getTime() + offsetMs).toISOString();
};

type Settings = { from_name: string; from_email: string; reply_domain: string | null; booking_link: string };
async function loadSettings(): Promise<Settings> {
  const { data } = await db.from("email_settings").select("*").eq("id", 1).maybeSingle();
  return (data ?? { from_name: "The Ecom Syndicate", from_email: "team@ecomsyndicatehq.com", reply_domain: null, booking_link: "" }) as Settings;
}

async function stop(enrollmentId: number, reason: string) {
  const now = new Date().toISOString();
  await db.from("email_sequence_enrollments")
    .update({ status: "stopped", stop_reason: reason, stopped_at: now, updated_at: now })
    .eq("id", enrollmentId).eq("status", "active");
}

type Due = { enrollment_id: number; contact_id: number; step: number; unsubscribe_token: string; cold_at: string };

async function sendOne(due: Due, settings: Settings, maxStep: number) {
  const base = { enrollment_id: due.enrollment_id, contact_id: due.contact_id, step: due.step };
  const { data: contact } = await db.from("contacts")
    .select("id, first_name, last_name, email_jsonb, sales_id, status").eq("id", due.contact_id).maybeSingle();
  if (!contact) return { ...base, skipped: "no_contact" };
  if (contact.status !== "cold") { await stop(due.enrollment_id, "not_cold"); return { ...base, stopped: "not_cold" }; }
  const to = String((contact.email_jsonb ?? []).find((e: any) => EMAIL_RE.test(String(e?.email ?? "").trim()))?.email ?? "")
    .trim().toLowerCase();
  if (!to) { await stop(due.enrollment_id, "no_email"); return { ...base, stopped: "no_email" }; }
  const { data: unsub } = await db.rpc("esy_is_unsubscribed", { p_contact_id: contact.id });
  if (unsub === true) { await stop(due.enrollment_id, "unsubscribed"); return { ...base, stopped: "unsubscribed" }; }
  const { count: replies } = await db.from("email_replies").select("id", { count: "exact", head: true })
    .eq("contact_id", contact.id).gte("received_at", due.cold_at);
  if ((replies ?? 0) > 0) { await stop(due.enrollment_id, "replied"); return { ...base, stopped: "replied" }; }

  const { data: step } = await db.from("email_sequence_steps").select("step, name, subject, body_text, body_html")
    .eq("sequence_key", "cold_lead").eq("step", due.step).maybeSingle();
  if (!step) return { ...base, skipped: "no_step" };

  // Claim the step first: unique (enrollment_id, step) means a step can never be sent twice.
  const { data: claim, error: claimErr } = await db.from("email_sequence_sends")
    .insert({ enrollment_id: due.enrollment_id, step: due.step, status: "sending" }).select("id").single();
  if (claimErr || !claim) return { ...base, skipped: "already_claimed" };

  let sale: any = null;
  if (contact.sales_id != null) {
    const { data } = await db.from("sales").select("id, first_name, last_name, email, disabled").eq("id", contact.sales_id).maybeSingle();
    if (data && !data.disabled) sale = data;
  }
  const values: Record<string, string> = { ...(mergeValues(contact, sale ?? {}, settings.booking_link ?? "", null) as Record<string, string>) };
  if (!values.rep_name) values.rep_name = TEAM_NAME;
  if (!values.rep_first_name) values.rep_first_name = TEAM_NAME;
  const unsubscribeUrl = Deno.env.get("SUPABASE_URL") + "/functions/v1/email-unsubscribe?t=" + due.unsubscribe_token;
  values.unsubscribe_url = unsubscribeUrl;
  const htmlValues: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) htmlValues[k] = k === "unsubscribe_url" ? v : escapeHtml(v ?? "");

  const subject = renderMerge(step.subject, values as any).replace(/\s+/g, " ").trim();
  const text = renderMerge(step.body_text, values as any);
  const html = renderMerge(step.body_html, htmlValues as any);
  const leftover = [...new Set([
    ...missingFields(step.subject, values as any), ...missingFields(step.body_text, values as any),
    ...missingFields(step.body_html, htmlValues as any)])];
  if (leftover.length) {
    await db.from("email_sequence_sends").delete().eq("id", claim.id);
    return { ...base, failed: "missing_fields", fields: leftover };
  }

  const token = randomToken();
  const replyTo = [String(sale?.email ?? "").trim()].filter((e) => EMAIL_RE.test(e));
  if (settings.reply_domain) replyTo.push("reply+" + token + "@" + settings.reply_domain);
  const repName = sale ? [sale.first_name, sale.last_name].filter(Boolean).join(" ") : "";
  const fromHeader = (repName ? repName + " | " : "") + settings.from_name + " <" + settings.from_email + ">";
  const templateName = step.name;

  const { data: row, error: insErr } = await db.from("emails_sent").insert({
    contact_id: contact.id, template_id: null, template_name: templateName, scenario: "Cold lead sequence",
    sales_id: sale?.id ?? null, from_email: settings.from_email, to_email: to, reply_to: replyTo,
    subject, body: text, status: "sending", reply_token: token,
  }).select("id, created_at").single();
  if (insErr || !row) {
    console.error("emails_sent insert", insErr);
    await db.from("email_sequence_sends").delete().eq("id", claim.id);
    return { ...base, failed: "db_error" };
  }

  let status: "sent" | "failed" = "failed";
  let providerId: string | null = null;
  let error: string | null = null;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + Deno.env.get("RESEND_API_KEY"),
        "Content-Type": "application/json",
        "Idempotency-Key": "esy-seq-" + due.enrollment_id + "-" + due.step,
      },
      body: JSON.stringify({
        from: fromHeader, to: [to], subject, text, html, reply_to: replyTo,
        headers: {
          "X-ESY-Ref": "E" + row.id,
          "List-Unsubscribe": "<" + unsubscribeUrl + ">",
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        tags: [
          { name: "email_sent_id", value: String(row.id) },
          { name: "sequence", value: "cold_lead" },
          { name: "step", value: String(due.step) },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const out = await res.json().catch(() => ({}));
    if (res.ok && out?.id) { status = "sent"; providerId = String(out.id); }
    else error = String(out?.message ?? "Resend HTTP " + res.status).slice(0, 300);
  } catch (e) {
    error = String(e).slice(0, 300);
  }

  const { data: note } = await db.from("contact_notes").insert({
    contact_id: contact.id,
    text: outboundNoteText({ id: row.id, status, subject, body: text, to, repName: repName || TEAM_NAME, templateName }),
    date: new Date().toISOString(), status: contact.status ?? null, sales_id: sale?.id ?? null,
  }).select("id").single();
  await db.from("emails_sent").update({ status, provider_id: providerId, error, note_id: note?.id ?? null }).eq("id", row.id);
  if (status === "sent") {
    await db.from("email_sequence_sends").update({ status, email_sent_id: row.id }).eq("id", claim.id);
    const now = new Date().toISOString();
    await db.from("email_sequence_enrollments").update({
      last_step_sent: due.step, updated_at: now,
      ...(due.step >= maxStep ? { status: "completed", stopped_at: now, stop_reason: "completed" } : {}),
    }).eq("id", due.enrollment_id);
  } else {
    // Free the claim so the next run retries this step.
    await db.from("email_sequence_sends").delete().eq("id", claim.id);
  }
  return { ...base, status, email_sent_id: row.id, error };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { message: "Method Not Allowed" });
  const secret = Deno.env.get("COLD_SEQUENCE_CRON_SECRET") ?? "";
  if (!safeEq(req.headers.get("x-cron-secret") ?? "", secret)) return json(401, { message: "Unauthorized" });
  try {
    const body = await req.json().catch(() => ({}));
    const force = body?.force === true;
    if (!(Deno.env.get("RESEND_API_KEY") ?? "").trim()) return json(503, { message: "RESEND_API_KEY is not set" });
    if (!force) {
      const { data: locked } = await db.rpc("crm_is_locked");
      if (locked !== false) return json(200, { ok: true, skipped: "crm_locked" });
    }
    const { count: today } = await db.from("emails_sent").select("id", { count: "exact", head: true })
      .gte("created_at", nyDayStartIso()).neq("status", "test");
    const room = Math.max(0, DAILY_CAP - (today ?? 0));
    const limit = Math.min(room, Number.isInteger(body?.limit) ? body.limit : 60);
    if (limit <= 0) return json(200, { ok: true, skipped: "daily_cap", sent_today: today });

    const { data: dueRows, error } = await db.rpc("esy_cold_seq_due", { p_limit: 500 });
    if (error) throw error;
    let due = (dueRows ?? []) as Due[];
    if (body?.enrollment_id != null) due = due.filter((d) => Number(d.enrollment_id) === Number(body.enrollment_id));
    due = due.slice(0, limit);

    const { data: maxRow } = await db.from("email_sequence_steps").select("step")
      .eq("sequence_key", "cold_lead").eq("active", true).order("step", { ascending: false }).limit(1).maybeSingle();
    const settings = await loadSettings();
    const results = [];
    for (const d of due) results.push(await sendOne(d, settings, maxRow?.step ?? 5));
    return json(200, { ok: true, due: due.length, sent_today_before: today, results });
  } catch (e) {
    console.error("cold-sequence-send", e);
    return json(500, { message: String(e).slice(0, 300) });
  }
});
