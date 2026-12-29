// Send, void, and configure client invoices (Airwallex Billing).
//
// POST (signed-in CRM user), JSON:
//   { action: "status" }
//   { action: "send", contact_id, amount_cents, idempotency_key, start_new_contract? }
//   { action: "void", invoice_id }                         admin only
//   { action: "set_price", max_total_cents }               admin only
//   { action: "override_cap", contact_id, locked_total_cents }  admin only
//
// Any active CRM user may send, for a contact they can already read.
// Amount, currency, and the contract cap are enforced here and in invoice_reserve.
// Nothing is sent until the caller confirms. Off when Airwallex secrets are unset.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { corsHeaders, OptionsMiddleware } from "../_shared/cors.ts";
import { createErrorResponse } from "../_shared/utils.ts";
import { AuthMiddleware, UserMiddleware } from "../_shared/authentication.ts";
import { getUserSale } from "../_shared/getUserSale.ts";
import { airwallex, airwallexConfigured } from "../_shared/airwallex.ts";
import {
  CURRENCY,
  INVOICE_DESCRIPTION,
  formatUsd,
  parseAmountCents,
} from "../_shared/invoiceRules.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const trunc = (s: unknown, n = 300) => String(s ?? "").slice(0, n);

const contactName = (c: any) =>
  [c.first_name, c.last_name === "-" ? "" : c.last_name]
    .map((s: unknown) => String(s ?? "").trim())
    .filter(Boolean)
    .join(" ");

const contactEmail = (c: any) =>
  String(
    (c.email_jsonb ?? []).find((e: any) =>
      EMAIL_RE.test(String(e?.email ?? "").trim()),
    )?.email ?? "",
  )
    .trim()
    .toLowerCase();

async function isLocked(): Promise<boolean> {
  const { data, error } = await db.rpc("crm_is_locked");
  if (error) return true;
  return data === true;
}

async function addEvent(
  invoice: any,
  event: string,
  actor: number | null,
  detail: string | null,
  dedupe: string,
) {
  const { error } = await db.from("invoice_events").insert({
    invoice_id: invoice.id,
    contract_id: invoice.contract_id,
    contact_id: invoice.contact_id,
    event,
    actor_sales_id: actor,
    detail,
    dedupe_key: dedupe,
  });
  if (error && error.code !== "23505") throw error;
}

async function ensureCustomer(contact: any, email: string, name: string) {
  const { data: existing } = await db
    .from("airwallex_customers")
    .select("billing_customer_id")
    .eq("contact_id", contact.id)
    .maybeSingle();
  if (existing?.billing_customer_id)
    return existing.billing_customer_id as string;

  const payload: Record<string, unknown> = {
    request_id: `crm-customer-${contact.id}`,
    name: name || email,
    email,
    type: "INDIVIDUAL",
    default_billing_currency: CURRENCY,
    metadata: { crm_contact_id: String(contact.id) },
  };
  const legal = (Deno.env.get("AIRWALLEX_LEGAL_ENTITY_ID") ?? "").trim();
  if (legal) payload.default_legal_entity_id = legal;

  const created = await airwallex("/api/v1/billing/billing_customers/create", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  let id = created.body?.id as string | undefined;
  if (!id && created.body?.code === "duplicate_request_id") {
    const listed = await airwallex(
      `/api/v1/billing/billing_customers?email=${encodeURIComponent(email)}`,
    );
    id = listed.body?.items?.[0]?.id;
  }
  if (!id) throw new Error("Could not create the billing customer");
  await db.from("airwallex_customers").upsert({
    contact_id: contact.id,
    billing_customer_id: id,
    email,
    updated_at: new Date().toISOString(),
  });
  return id;
}

async function deliverEmail(opts: {
  to: string;
  name: string;
  amountCents: number;
  url: string;
  replyTo: string;
}) {
  const key = (Deno.env.get("RESEND_API_KEY") ?? "").trim();
  if (!key) throw new Error("Email sending is not configured");
  const { data: settings } = await db
    .from("email_settings")
    .select("from_name, from_email")
    .eq("id", 1)
    .maybeSingle();
  const fromName = settings?.from_name || "The Ecom Syndicate";
  const fromEmail = settings?.from_email || "team@ecomsyndicatehq.com";
  const amount = formatUsd(opts.amountCents);
  const text = [
    `Hello${opts.name ? " " + opts.name : ""},`,
    "",
    `The Ecom Syndicate has sent you an invoice for ${amount}.`,
    INVOICE_DESCRIPTION + ".",
    "",
    `Pay here: ${opts.url}`,
    "",
    "The Ecom Syndicate",
  ].join("\n");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `${fromName} <${fromEmail}>`,
      to: [opts.to],
      subject: `Invoice from The Ecom Syndicate — ${amount}`,
      text,
      reply_to: EMAIL_RE.test(opts.replyTo) ? [opts.replyTo] : undefined,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const out = await res.json().catch(() => ({}));
    throw new Error(String(out?.message ?? `Email HTTP ${res.status}`));
  }
}

async function sendInvoice(sale: any, body: any) {
  const contactId = Number(body?.contact_id);
  const amountCents = parseAmountCents(body?.amount_cents);
  const idem = String(body?.idempotency_key ?? "").trim();
  const startNew = body?.start_new_contract === true;
  if (!Number.isInteger(contactId) || !amountCents || idem.length < 8) {
    return json(400, {
      code: "bad_request",
      message: "contact_id, amount_cents and idempotency_key are required",
    });
  }

  const { data: prior } = await db
    .from("invoices")
    .select("*")
    .eq("idempotency_key", idem)
    .maybeSingle();
  if (prior && prior.status !== "sending" && prior.status !== "failed") {
    return json(200, { ok: true, invoice: prior, replay: true });
  }

  const { data: contact } = await db
    .from("contacts")
    .select("id, first_name, last_name, email_jsonb, status")
    .eq("id", contactId)
    .maybeSingle();
  if (!contact)
    return json(404, { code: "not_found", message: "Contact not found" });
  if (contact.status === "dnc")
    return json(422, {
      code: "do_not_contact",
      message: "This contact is marked do not contact",
    });
  const { data: unsub } = await db.rpc("esy_is_unsubscribed", {
    p_contact_id: contactId,
  });
  if (unsub === true)
    return json(422, {
      code: "unsubscribed",
      message: "This contact has unsubscribed",
    });

  const email = contactEmail(contact);
  const name = contactName(contact);
  if (!email)
    return json(422, {
      code: "no_email",
      message: "This contact has no valid email address",
    });

  const reserved = await db.rpc("invoice_reserve", {
    p_contact_id: contactId,
    p_amount_cents: amountCents,
    p_idempotency_key: idem,
    p_sales_id: sale.id,
    p_name: name,
    p_email: email,
    p_start_new_contract: startNew,
  });
  if (reserved.error) {
    const msg = String(reserved.error.message ?? "");
    const map: Record<string, [number, string]> = {
      EXCEEDS_CAP: [
        409,
        "That amount is more than this contract's remaining balance",
      ],
      NEEDS_NEW_CONTRACT: [
        409,
        "This contract is paid in full. Confirm a new contract to invoice again.",
      ],
      CONTRACT_STILL_OPEN: [409, "This contract still has a remaining balance"],
      CRM_CLOSED_FOR_SHABBAT: [423, "The CRM is closed for Shabbat"],
      BAD_AMOUNT: [422, "Enter a valid amount"],
    };
    for (const [k, [status, message]] of Object.entries(map)) {
      if (msg.includes(k))
        return json(status, { code: k.toLowerCase(), message });
    }
    if (reserved.error.code === "23505")
      return json(409, {
        code: "in_progress",
        message: "An invoice is already being sent to this contact",
      });
    console.error("invoice_reserve", reserved.error);
    return json(500, {
      code: "db_error",
      message: "Could not start the invoice",
    });
  }

  const invoiceId = Number(reserved.data);
  const { data: row } = await db
    .from("invoices")
    .select("*")
    .eq("id", invoiceId)
    .single();
  if (row.status === "sent" || row.status === "paid")
    return json(200, { ok: true, invoice: row, replay: true });

  const fail = async (message: string) => {
    await db
      .from("invoices")
      .update({
        status: "failed",
        error: trunc(message),
        updated_at: new Date().toISOString(),
      })
      .eq("id", invoiceId);
    await db.rpc("invoice_refresh_contract", {
      p_contract_id: row.contract_id,
    });
    await addEvent(
      row,
      "failed",
      sale.id,
      trunc(message, 200),
      `failed:${invoiceId}`,
    );
    return json(502, { code: "send_failed", message });
  };

  try {
    const customerId = await ensureCustomer(contact, email, name);
    const legal = (Deno.env.get("AIRWALLEX_LEGAL_ENTITY_ID") ?? "").trim();
    const account = (
      Deno.env.get("AIRWALLEX_LINKED_PAYMENT_ACCOUNT_ID") ?? ""
    ).trim();
    const createBody: Record<string, unknown> = {
      billing_customer_id: customerId,
      collection_method: "CHARGE_ON_CHECKOUT",
      currency: CURRENCY,
      days_until_due: 14,
      default_tax_percent: 0,
      memo: INVOICE_DESCRIPTION,
      request_id: idem,
      metadata: {
        crm_invoice_id: String(invoiceId),
        crm_contact_id: String(contactId),
      },
    };
    if (legal) createBody.legal_entity_id = legal;
    if (account) createBody.linked_payment_account_id = account;

    let created = await airwallex("/api/v1/billing/invoices/create", {
      method: "POST",
      body: JSON.stringify(createBody),
    });
    let awxId = created.body?.id as string | undefined;
    if (!awxId && created.body?.code === "duplicate_request_id") {
      const listed = await airwallex(
        `/api/v1/billing/invoices?billing_customer_id=${encodeURIComponent(customerId)}`,
      );
      awxId = (listed.body?.items ?? []).find(
        (it: any) => it?.metadata?.crm_invoice_id === String(invoiceId),
      )?.id;
    }
    if (!awxId) {
      return await fail(
        `Airwallex refused the invoice (${created.status}): ${trunc(created.body?.message ?? created.body?.code ?? "unknown", 160)}`,
      );
    }

    const current = await airwallex(`/api/v1/billing/invoices/${awxId}`);
    if (current.body?.status === "DRAFT") {
      const lines = await airwallex(
        `/api/v1/billing/invoices/${awxId}/add_line_items`,
        {
          method: "POST",
          body: JSON.stringify({
            request_id: `${idem}-lines`,
            line_items: [
              {
                quantity: 1,
                price: {
                  pricing_model: "FLAT",
                  flat_amount: amountCents / 100,
                  description: INVOICE_DESCRIPTION,
                  product: { name: INVOICE_DESCRIPTION },
                },
              },
            ],
          }),
        },
      );
      if (!lines.ok && lines.body?.code !== "duplicate_request_id") {
        return await fail(
          `Airwallex refused the line item (${lines.status}): ${trunc(lines.body?.message ?? "unknown", 160)}`,
        );
      }
      const finalized = await airwallex(
        `/api/v1/billing/invoices/${awxId}/finalize`,
        { method: "POST", body: "{}" },
      );
      if (!finalized.ok) {
        return await fail(
          `Airwallex could not finalize the invoice (${finalized.status})`,
        );
      }
      created = finalized;
    } else {
      created = current;
    }

    const hosted = created.body?.hosted_url as string | undefined;
    if (!hosted) return await fail("Airwallex did not return a payment link");

    const totalCents = Math.round(Number(created.body?.total_amount) * 100);
    if (
      String(created.body?.currency ?? "").toUpperCase() !== CURRENCY ||
      totalCents !== amountCents
    ) {
      return await fail("Airwallex returned a different amount or currency");
    }

    await deliverEmail({
      to: email,
      name,
      amountCents,
      url: hosted,
      replyTo: String(sale.email ?? ""),
    });

    const { data: saved } = await db
      .from("invoices")
      .update({
        status: "sent",
        airwallex_invoice_id: awxId,
        airwallex_customer_id: customerId,
        hosted_url: hosted,
        invoice_number: created.body?.number ?? null,
        email_status: "sent",
        error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", invoiceId)
      .select("*")
      .single();
    await addEvent(
      saved,
      "sent",
      sale.id,
      formatUsd(amountCents),
      `sent:${invoiceId}`,
    );
    return json(200, { ok: true, invoice: saved });
  } catch (e) {
    console.error("invoice send", String(e));
    return await fail("The invoice could not be sent. Try again in a minute.");
  }
}

async function voidInvoice(sale: any, invoiceId: number) {
  if (!sale.administrator)
    return json(403, {
      code: "admin_only",
      message: "Only an admin can void an invoice",
    });
  const { data: row } = await db
    .from("invoices")
    .select("*")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!row)
    return json(404, { code: "not_found", message: "Invoice not found" });
  if (row.status === "void") return json(200, { ok: true, invoice: row });
  if (row.status !== "sent")
    return json(409, {
      code: "not_voidable",
      message: "Only an unpaid invoice can be voided",
    });
  if (row.airwallex_invoice_id) {
    const voided = await airwallex(
      `/api/v1/billing/invoices/${row.airwallex_invoice_id}/void`,
      { method: "POST", body: "{}" },
    );
    if (!voided.ok && voided.body?.status !== "VOIDED") {
      return json(502, {
        code: "void_failed",
        message: "Airwallex could not void this invoice",
      });
    }
  }
  const { data: saved } = await db
    .from("invoices")
    .update({
      status: "void",
      voided_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id)
    .select("*")
    .single();
  await db.rpc("invoice_refresh_contract", { p_contract_id: row.contract_id });
  await addEvent(saved, "void", sale.id, null, `void:${row.id}`);
  return json(200, { ok: true, invoice: saved });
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
          const action = body?.action ?? "status";

          if (action === "status") {
            const { data: settings } = await db
              .from("invoice_settings")
              .select("max_total_cents")
              .eq("id", 1)
              .maybeSingle();
            return json(200, {
              ok: true,
              configured: airwallexConfigured(),
              env:
                (Deno.env.get("AIRWALLEX_ENV") ?? "sandbox").trim() ||
                "sandbox",
              max_total_cents: settings?.max_total_cents ?? 1_000_000,
            });
          }

          if (
            action === "set_price" ||
            action === "override_cap" ||
            action === "void" ||
            action === "send"
          ) {
            if (await isLocked())
              return json(423, {
                code: "CRM_CLOSED_FOR_SHABBAT",
                message: "The CRM is closed for Shabbat",
              });
          }

          if (action === "set_price") {
            if (!sale.administrator)
              return json(403, {
                code: "admin_only",
                message: "Only an admin can change the invoice price",
              });
            const cents = parseAmountCents(body?.max_total_cents);
            if (!cents)
              return json(422, {
                code: "bad_amount",
                message: "Enter a valid amount",
              });
            const { data, error } = await db.rpc("invoice_set_price", {
              p_new_cents: cents,
              p_sales_id: sale.id,
            });
            if (error)
              return json(400, {
                code: "error",
                message: "Could not save the price",
              });
            return json(200, { ok: true, max_total_cents: data });
          }

          if (action === "override_cap") {
            if (!sale.administrator)
              return json(403, {
                code: "admin_only",
                message: "Only an admin can change a client's locked total",
              });
            const contactId = Number(body?.contact_id);
            const cents = parseAmountCents(body?.locked_total_cents);
            if (!Number.isInteger(contactId) || !cents)
              return json(400, {
                code: "bad_request",
                message: "contact_id and amount are required",
              });
            const { data, error } = await db.rpc("invoice_override_cap", {
              p_contact_id: contactId,
              p_new_cents: cents,
              p_sales_id: sale.id,
            });
            if (error) {
              const msg = String(error.message ?? "");
              if (msg.includes("BELOW_COMMITTED"))
                return json(409, {
                  code: "below_committed",
                  message:
                    "The locked total cannot be below what is already open plus paid",
                });
              if (msg.includes("NO_OPEN_CONTRACT"))
                return json(409, {
                  code: "no_open_contract",
                  message: "This client has no open contract",
                });
              return json(400, {
                code: "error",
                message: "Could not change the locked total",
              });
            }
            return json(200, { ok: true, locked_total_cents: data });
          }

          if (action === "void" || action === "send") {
            if (!airwallexConfigured())
              return json(503, {
                code: "not_configured",
                message: "Invoicing is not connected yet",
              });
          }

          if (action === "void") {
            const id = Number(body?.invoice_id);
            if (!Number.isInteger(id))
              return json(400, {
                code: "bad_request",
                message: "invoice_id is required",
              });
            return await voidInvoice(sale, id);
          }
          if (action === "send") return await sendInvoice(sale, body);
          return json(400, { code: "bad_request", message: "Unknown action" });
        } catch (e) {
          console.error("airwallex-invoice", String(e));
          return json(500, { code: "error", message: "Internal Server Error" });
        }
      }),
    ),
  ),
);
