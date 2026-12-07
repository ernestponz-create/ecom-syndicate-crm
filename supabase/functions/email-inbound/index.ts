// Replies from leads -> a note on the lead (threaded with the email they answer) + a row in email_replies.
//
// Live: Resend "email.received" webhook (signed with Svix; secret RESEND_WEBHOOK_SECRET). The webhook only carries
// metadata, so the text is fetched from GET https://api.resend.com/emails/receiving/{email_id} (RESEND_API_KEY).
// Test: POST with header x-esy-test-secret = EMAIL_INBOUND_TEST_SECRET and a JSON body
//   { from, from_name?, to: ["reply+<token>@..."], subject?, text }  (logged with is_test = true).
// Matching, in order: reply+<token>@ address -> emails_sent.reply_token; else the latest email we sent to the
// sender's address; else a lead whose email is the sender's address. Unmatched replies are stored with no lead.
// Runs with the service role (no user session), so it keeps logging replies during the Shabbat lock,
// like lead-intake / calendly-webhook.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { replyNoteText, stripQuotedReply } from "../_shared/emailNotes.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const b64ToBytes = (s: string) =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)));

/** Svix signature check (what Resend webhooks use). */
async function verifySvix(
  raw: string,
  h: Headers,
  secret: string,
): Promise<boolean> {
  const id = h.get("svix-id"),
    ts = h.get("svix-timestamp"),
    sig = h.get("svix-signature");
  if (!id || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 5 * 60) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    b64ToBytes(secret.replace(/^whsec_/, "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = bytesToB64(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${id}.${ts}.${raw}`),
    ),
  );
  return sig.split(" ").some((p) => p.split(",")[1] === mac);
}

const safeEq = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

const bareEmail = (s: string) => {
  const m = String(s ?? "").match(/<([^>]+)>/);
  return (m ? m[1] : String(s ?? "")).trim().toLowerCase();
};
const displayName = (s: string) => {
  const m = String(s ?? "").match(/^\s*"?([^"<]+?)"?\s*</);
  return m ? m[1].trim() : null;
};
const htmlToText = (html: string) =>
  html
    .replace(/<(br|\/p|\/div|\/li)[^>]*>/gi, "\n")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n");

type Inbound = {
  providerId: string;
  from: string;
  fromName: string | null;
  to: string[];
  subject: string | null;
  text: string;
  receivedAt: string;
  isTest: boolean;
};

async function handleReply(m: Inbound) {
  const { data: dup } = await db
    .from("email_replies")
    .select("id, contact_id, note_id")
    .eq("provider_id", m.providerId)
    .maybeSingle();
  if (dup)
    return {
      ok: true,
      duplicate: true,
      reply_id: dup.id,
      contact_id: dup.contact_id,
      note_id: dup.note_id,
    };

  let sent: any = null;
  let contactId: number | null = null;
  let matchedBy: "reply_token" | "sender_email" | "none" = "none";
  const token = m.to
    .map((a) => bareEmail(a).match(/^reply\+([a-f0-9]{8,64})@/i)?.[1])
    .find(Boolean);
  if (token) {
    const { data } = await db
      .from("emails_sent")
      .select("id, contact_id, subject, created_at, sales_id")
      .eq("reply_token", token.toLowerCase())
      .maybeSingle();
    if (data) {
      sent = data;
      contactId = data.contact_id;
      matchedBy = "reply_token";
    }
  }
  if (!sent && m.from) {
    const { data } = await db
      .from("emails_sent")
      .select("id, contact_id, subject, created_at, sales_id")
      .eq("to_email", m.from)
      .neq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      sent = data;
      contactId = data.contact_id;
      matchedBy = "sender_email";
    }
  }
  if (!contactId && m.from) {
    const { data } = await db
      .from("contacts")
      .select("id")
      .filter("email_jsonb", "cs", JSON.stringify([{ email: m.from }]))
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      contactId = data.id;
      matchedBy = "sender_email";
    }
  }

  const text = stripQuotedReply(m.text);
  let noteId: number | null = null;
  if (contactId) {
    const { data: c } = await db
      .from("contacts")
      .select("status")
      .eq("id", contactId)
      .maybeSingle();
    const { data: note, error } = await db
      .from("contact_notes")
      .insert({
        contact_id: contactId,
        text: replyNoteText({
          fromEmail: m.from,
          fromName: m.fromName,
          subject: m.subject,
          text,
          receivedAt: m.receivedAt,
          sent,
          isTest: m.isTest,
        }),
        date: m.receivedAt,
        status: c?.status ?? null,
        sales_id: null,
      })
      .select("id")
      .single();
    if (error) console.error("reply note", error);
    noteId = note?.id ?? null;
  }
  const { data: row, error } = await db
    .from("email_replies")
    .insert({
      email_sent_id: sent?.id ?? null,
      contact_id: contactId,
      from_email: m.from,
      from_name: m.fromName,
      to_emails: m.to,
      subject: m.subject,
      text_body: text,
      provider_id: m.providerId,
      matched_by: matchedBy,
      is_test: m.isTest,
      note_id: noteId,
      received_at: m.receivedAt,
    })
    .select("id")
    .single();
  if (error) throw error;
  return {
    ok: true,
    reply_id: row.id,
    contact_id: contactId,
    email_sent_id: sent?.id ?? null,
    matched_by: matchedBy,
    note_id: noteId,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST")
    return json(405, { message: "Method Not Allowed" });
  const raw = await req.text();
  try {
    // 1) Test / simulated reply
    const testHeader = req.headers.get("x-esy-test-secret");
    if (testHeader != null) {
      const secret = Deno.env.get("EMAIL_INBOUND_TEST_SECRET") ?? "";
      if (!safeEq(testHeader, secret))
        return json(401, { message: "Unauthorized" });
      const b = JSON.parse(raw || "{}");
      const from = bareEmail(b.from);
      if (!from || !b.text)
        return json(400, { message: "from and text are required" });
      const out = await handleReply({
        providerId: String(b.provider_id ?? "test-" + crypto.randomUUID()),
        from,
        fromName: b.from_name ?? displayName(b.from),
        to: (Array.isArray(b.to) ? b.to : [b.to]).filter(Boolean).map(String),
        subject: b.subject ?? null,
        text: String(b.text),
        receivedAt: new Date().toISOString(),
        isTest: true,
      });
      return json(200, out);
    }

    // 2) Resend webhook
    const whSecret = Deno.env.get("RESEND_WEBHOOK_SECRET") ?? "";
    if (!whSecret)
      return json(503, {
        message:
          "Inbound email is not configured yet (no RESEND_WEBHOOK_SECRET)",
      });
    if (!(await verifySvix(raw, req.headers, whSecret)))
      return json(401, { message: "Invalid signature" });
    const evt = JSON.parse(raw);
    if (evt?.type !== "email.received")
      return json(200, { ok: true, ignored: evt?.type ?? null });
    const d = evt.data ?? {};
    let text = "",
      fromHeader = d.from ?? "",
      subject = d.subject ?? null;
    const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    if (apiKey && d.email_id) {
      const r = await fetch(
        `https://api.resend.com/emails/receiving/${encodeURIComponent(d.email_id)}`,
        {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (r.ok) {
        const full = await r.json();
        text = full.text || (full.html ? htmlToText(full.html) : "");
        fromHeader = full.headers?.from ?? full.from ?? fromHeader;
        subject = full.subject ?? subject;
      } else console.error("resend receiving get", r.status, await r.text());
    }
    const out = await handleReply({
      providerId: String(d.email_id ?? evt.created_at),
      from: bareEmail(d.from ?? fromHeader),
      fromName: displayName(fromHeader),
      to: [...(d.to ?? []), ...(d.cc ?? []), ...(d.received_for ?? [])].map(
        String,
      ),
      subject,
      text: text || "(could not read the message text)",
      receivedAt: d.created_at ?? new Date().toISOString(),
      isTest: false,
    });
    return json(200, out);
  } catch (e) {
    console.error("email-inbound", e);
    return json(500, { message: "error" });
  }
});
