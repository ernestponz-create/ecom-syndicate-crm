// Airwallex -> CRM webhook. Verifies x-timestamp + x-signature, then updates invoice status.
// Events used: invoice.payment.paid, invoice.voided, invoice.finalized, invoice.updated.
// Unknown invoices return 200 so Airwallex does not retry forever.
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import {
  paymentMatchesInvoice,
  verifyAirwallexSignature,
} from "../_shared/airwallexWebhook.ts";
import { CURRENCY } from "../_shared/invoiceRules.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

async function addEvent(row: any, event: string, dedupe: string) {
  const { error } = await db.from("invoice_events").insert({
    invoice_id: row.id,
    contract_id: row.contract_id,
    contact_id: row.contact_id,
    event,
    detail: null,
    dedupe_key: dedupe,
  });
  if (error && error.code !== "23505") throw error;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST")
    return json(405, { message: "Method Not Allowed" });
  const secret = (Deno.env.get("AIRWALLEX_WEBHOOK_SECRET") ?? "").trim();
  if (!secret)
    return json(503, {
      code: "not_configured",
      message: "Webhook secret is not set",
    });

  const rawBody = await req.text();
  const ok = await verifyAirwallexSignature({
    secret,
    timestamp: req.headers.get("x-timestamp") ?? "",
    rawBody,
    signature: req.headers.get("x-signature") ?? "",
  });
  if (!ok) return json(401, { message: "Unauthorized" });

  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json(400, { message: "Bad JSON" });
  }

  const eventId = String(payload?.id ?? "");
  const name = String(payload?.name ?? "");
  const obj = payload?.data?.object ?? payload?.data ?? {};
  const awxId = String(obj?.id ?? "");
  if (!eventId || !awxId) return json(200, { ignored: true });

  const { error: seenErr } = await db
    .from("invoice_webhook_events")
    .insert({ event_id: eventId });
  if (seenErr?.code === "23505")
    return json(200, { ok: true, duplicate: true });
  if (seenErr) {
    console.error("webhook idempotency", seenErr);
    return json(500, { message: "Internal Server Error" });
  }

  const forget = async () => {
    await db.from("invoice_webhook_events").delete().eq("event_id", eventId);
  };

  try {
    const { data: row } = await db
      .from("invoices")
      .select("*")
      .eq("airwallex_invoice_id", awxId)
      .maybeSingle();
    if (!row) return json(200, { ignored: true, reason: "unknown invoice" });

    if (
      name === "invoice.payment.paid" ||
      (name === "invoice.updated" && obj.payment_status === "PAID")
    ) {
      if (
        !paymentMatchesInvoice({
          currency: obj.currency,
          totalAmount: obj.total_amount,
          expectedCents: row.amount_cents,
          expectedCurrency: row.currency || CURRENCY,
        })
      ) {
        console.error("webhook amount mismatch", row.id);
        await forget();
        return json(409, { code: "amount_mismatch" });
      }
      if (row.status !== "paid") {
        await db
          .from("invoices")
          .update({
            status: "paid",
            paid_at: obj.paid_at ?? new Date().toISOString(),
            hosted_url: obj.hosted_url ?? row.hosted_url,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id);
        await addEvent(row, "paid", `paid:${row.id}`);
        await db.rpc("invoice_refresh_contract", {
          p_contract_id: row.contract_id,
        });
      }
      return json(200, { ok: true, status: "paid" });
    }

    if (name === "invoice.voided" || obj.status === "VOIDED") {
      if (row.status === "sent" || row.status === "sending") {
        await db
          .from("invoices")
          .update({
            status: "void",
            voided_at: obj.voided_at ?? new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id);
        await addEvent(row, "void", `void:${row.id}`);
        await db.rpc("invoice_refresh_contract", {
          p_contract_id: row.contract_id,
        });
      }
      return json(200, { ok: true, status: "void" });
    }

    if (name === "invoice.finalized" || name === "invoice.updated") {
      if (obj.hosted_url && !row.hosted_url) {
        await db
          .from("invoices")
          .update({
            hosted_url: obj.hosted_url,
            invoice_number: obj.number ?? row.invoice_number,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id);
      }
      return json(200, { ok: true });
    }

    return json(200, { ignored: true, reason: `event ${name} not used` });
  } catch (e) {
    console.error("airwallex-webhook", String(e));
    await forget();
    return json(500, { message: "Internal Server Error" });
  }
});
