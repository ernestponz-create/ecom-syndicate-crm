// "Email" button on a lead page: send a template email (Resend) and log it on the lead's timeline.
//
// POST (signed-in CRM user, Authorization: Bearer <user JWT>), JSON body:
//   { action: "status" }  -> { ok, mode: "live" | "test", reply_domain }
//   { action: "send", contact_id, template_id?, subject, body }
//       subject/body may still contain {{merge_fields}}; they are filled here from the lead, the rep and settings.
// Test mode: while the RESEND_API_KEY secret is not set nothing is emailed. The rendered email is printed to the
// function log, saved in emails_sent with status "test" and noted on the lead as "Email (TEST – not sent)".
// Shabbat: refuses while public.crm_is_locked() (reps cannot send during the lock).
// Reply-To = the rep's own email, plus reply+<token>@<email_settings.reply_domain> when a reply domain is set, so
// the lead's answer reaches the rep AND is logged on the lead by the email-inbound function.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { corsHeaders, OptionsMiddleware } from "../_shared/cors.ts";
import { createErrorResponse } from "../_shared/utils.ts";
import { AuthMiddleware, UserMiddleware } from "../_shared/authentication.ts";
import { getUserSale } from "../_shared/getUserSale.ts";
import {
  mergeValues,
  missingFields,
  renderMerge,
} from "../_shared/emailMerge.ts";
import { outboundNoteText } from "../_shared/emailNotes.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const isLive = () => (Deno.env.get("RESEND_API_KEY") ?? "").trim().length > 0;

const randomToken = () => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
};

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

const toHtml = (text: string) =>
  '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#111">' +
  text
    .split(/\n{2,}/)
    .map(
      (p) =>
        "<p>" +
        escapeHtml(p)
          .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
          .replace(/\n/g, "<br>") +
        "</p>",
    )
    .join("") +
  "</div>";

async function isLocked(): Promise<boolean> {
  const { data, error } = await db.rpc("crm_is_locked");
  if (error) {
    console.error("crm_is_locked", error);
    return true; // fail closed for user sends
  }
  return data === true;
}

async function loadSettings() {
  const { data } = await db
    .from("email_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  return (data ?? {
    from_name: "The Ecom Syndicate",
    from_email: "team@ecomsyndicatehq.com",
    reply_domain: null,
    booking_link: "https://calendly.com/ernestponz/30min",
  }) as {
    from_name: string;
    from_email: string;
    reply_domain: string | null;
    booking_link: string;
  };
}

async function send(sale: any, body: any) {
  const contactId = Number(body?.contact_id);
  if (!Number.isInteger(contactId))
    return json(400, {
      code: "bad_request",
      message: "contact_id is required",
    });
  const rawSubject = String(body?.subject ?? "").trim();
  const rawBody = String(body?.body ?? "").trim();
  if (!rawSubject || !rawBody)
    return json(422, {
      code: "empty",
      message: "Subject and message are required",
    });
  if (rawSubject.length > 300 || rawBody.length > 20000)
    return json(422, { code: "too_long", message: "The email is too long" });

  const { data: contact } = await db
    .from("contacts")
    .select("id, first_name, last_name, email_jsonb, sales_id, status")
    .eq("id", contactId)
    .maybeSingle();
  if (!contact)
    return json(404, { code: "not_found", message: "Lead not found" });
  if (
    !sale.administrator &&
    contact.sales_id != null &&
    contact.sales_id !== sale.id
  )
    return json(403, {
      code: "not_owner",
      message: "Only the lead's owner or an admin can email this lead",
    });
  // Assigned Only users must not email unassigned leads (sales_id IS NULL).
  if (!sale.administrator && sale.assigned_only && contact.sales_id == null)
    return json(403, {
      code: "assigned_only",
      message: "Assigned Only users cannot email unassigned leads",
    });

  const to = String(
    (contact.email_jsonb ?? []).find((e: any) =>
      EMAIL_RE.test(String(e?.email ?? "").trim()),
    )?.email ?? "",
  )
    .trim()
    .toLowerCase();
  if (!to)
    return json(422, {
      code: "no_email",
      message: "This lead has no valid email address",
    });

  let template: any = null;
  if (body?.template_id != null) {
    const { data } = await db
      .from("email_templates")
      .select("id, name, scenario")
      .eq("id", Number(body.template_id))
      .maybeSingle();
    template = data;
  }

  const settings = await loadSettings();
  const now = new Date().toISOString();
  const { data: meeting } = await db
    .from("meetings")
    .select("start_time, invitee_timezone, meeting_url")
    .eq("contact_id", contactId)
    .eq("status", "active")
    .gte("start_time", now)
    .order("start_time", { ascending: true })
    .limit(1)
    .maybeSingle();
  const values = mergeValues(contact, sale, settings.booking_link, meeting);
  const subject = renderMerge(rawSubject, values).replace(/\s+/g, " ").trim();
  const text = renderMerge(rawBody, values);
  const missing = [
    ...new Set([
      ...missingFields(rawSubject, values),
      ...missingFields(rawBody, values),
    ]),
  ];
  if (missing.length)
    return json(422, {
      code: "missing_fields",
      message: `Fill in or remove these before sending: ${missing.map((m) => "{{" + m + "}}").join(", ")}`,
    });

  const repName = [sale.first_name, sale.last_name].filter(Boolean).join(" ");
  const token = randomToken();
  const replyTo = [String(sale.email ?? "").trim()].filter((e) =>
    EMAIL_RE.test(e),
  );
  if (settings.reply_domain)
    replyTo.push(`reply+${token}@${settings.reply_domain}`);
  const live = isLive();
  const fromHeader = `${repName ? repName + " | " : ""}${settings.from_name} <${settings.from_email}>`;

  const { data: row, error: insErr } = await db
    .from("emails_sent")
    .insert({
      contact_id: contactId,
      template_id: template?.id ?? null,
      template_name: template?.name ?? null,
      scenario: template?.scenario ?? null,
      sales_id: sale.id,
      from_email: settings.from_email,
      to_email: to,
      reply_to: replyTo,
      subject,
      body: text,
      status: live ? "sending" : "test",
      reply_token: token,
    })
    .select("id, created_at")
    .single();
  if (insErr) {
    console.error("emails_sent insert", insErr);
    return json(500, { code: "db_error", message: "Could not save the email" });
  }

  let status: "sent" | "test" | "failed" = "test";
  let providerId: string | null = null;
  let error: string | null = null;
  if (!live) {
    console.warn(
      "[email-send TEST MODE – not sent]",
      JSON.stringify({
        email_sent_id: row.id,
        from: fromHeader,
        to,
        reply_to: replyTo,
        subject,
        text,
      }),
    );
  } else {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `esy-${token}`,
        },
        body: JSON.stringify({
          from: fromHeader,
          to: [to],
          subject,
          text,
          html: toHtml(text),
          reply_to: replyTo,
          headers: { "X-ESY-Ref": `E${row.id}` },
          tags: [{ name: "email_sent_id", value: String(row.id) }],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      const out = await res.json().catch(() => ({}));
      if (res.ok && out?.id) {
        status = "sent";
        providerId = String(out.id);
      } else {
        status = "failed";
        error = String(out?.message ?? `Resend HTTP ${res.status}`).slice(
          0,
          300,
        );
      }
    } catch (e) {
      status = "failed";
      error = String(e).slice(0, 300);
    }
  }

  const { data: note } = await db
    .from("contact_notes")
    .insert({
      contact_id: contactId,
      text: outboundNoteText({
        id: row.id,
        status,
        subject,
        body: text,
        to,
        repName,
        templateName: template?.name,
      }),
      date: now,
      status: contact.status ?? null,
      sales_id: sale.id,
    })
    .select("id")
    .single();
  await db
    .from("emails_sent")
    .update({
      status,
      provider_id: providerId,
      error,
      note_id: note?.id ?? null,
    })
    .eq("id", row.id);

  if (status === "failed")
    return json(502, {
      code: "send_failed",
      message: `The email could not be sent: ${error}`,
      id: row.id,
    });
  return json(200, {
    ok: true,
    id: row.id,
    status,
    mode: live ? "live" : "test",
    to,
    subject,
  });
}

Deno.serve(async (req: Request) =>
  OptionsMiddleware(req, async (req) =>
    AuthMiddleware(req, async (req) =>
      UserMiddleware(req, async (req, user) => {
        const sale = user ? await getUserSale(user) : null;
        if (!sale || sale.disabled)
          return createErrorResponse(401, "Unauthorized");
        if (req.method !== "POST")
          return createErrorResponse(405, "Method Not Allowed");
        try {
          const body = await req.json().catch(() => ({}));
          const action = body?.action ?? "send";
          if (action === "status") {
            const s = await loadSettings();
            return json(200, {
              ok: true,
              mode: isLive() ? "live" : "test",
              reply_domain: s.reply_domain,
            });
          }
          if (action !== "send")
            return json(400, {
              code: "bad_request",
              message: "Unknown action",
            });
          if (await isLocked())
            return json(423, {
              code: "CRM_CLOSED_FOR_SHABBAT",
              message:
                "The CRM is closed for Shabbat. Emails can be sent after havdalah.",
            });
          return await send(sale, body);
        } catch (e) {
          console.error("email-send", e);
          return json(500, {
            code: "error",
            message: "Something went wrong. Please try again.",
          });
        }
      }),
    ),
  ),
);
