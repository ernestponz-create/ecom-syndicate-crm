// "Send contract" for a lead (DocuSeal e-signature). Called by the CRM lead page.
//
// POST (signed-in CRM user, Authorization: Bearer <user JWT>), JSON body:
//   { action: "send", contact_id: 123, payment_option: "Option A"|"Option B",
//     effective_date: "YYYY-MM-DD" }  -> creates the DocuSeal submission, prefilled from the lead
//   { action: "link", contract_id: 45 }  -> a fresh link to the signed PDF (+ audit log)
// Switched off by default: public.contract_settings.enabled = false and no DOCUSEAL_API_TOKEN secret.
// Responses when not ready: 401 (not signed in), 409 {code:"not_enabled"}, 503 {code:"not_configured"}.
// The lead is read here with the service role; the browser never sends lead data.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import { corsHeaders, OptionsMiddleware } from "../_shared/cors.ts";
import { createErrorResponse } from "../_shared/utils.ts";
import { AuthMiddleware, UserMiddleware } from "../_shared/authentication.ts";
import { getUserSale } from "../_shared/getUserSale.ts";
import {
  buildSubmissionBody,
  formatEffectiveDate,
  isPaymentOption,
  type ContractSettings,
  type PaymentOption,
  leadEmail,
  leadName,
} from "../_shared/contractFields.ts";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const trunc = (s: unknown, n = 300) => String(s ?? "").slice(0, n);

async function loadSettings(): Promise<ContractSettings | null> {
  const { data } = await db
    .from("contract_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  return (data as ContractSettings | null) ?? null;
}

async function docuseal(
  s: ContractSettings,
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; body: any }> {
  const token = Deno.env.get("DOCUSEAL_API_TOKEN") ?? "";
  const res = await fetch(s.docuseal_base_url.replace(/\/+$/, "") + path, {
    ...init,
    headers: {
      "X-Auth-Token": token,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  return { ok: res.ok, status: res.status, body };
}

async function sendContract(
  sale: any,
  contactId: number,
  s: ContractSettings,
  opts: { paymentOption: PaymentOption; effectiveDate: string },
) {
  const { data: contact } = await db
    .from("contacts")
    .select(
      "id, first_name, last_name, email_jsonb, phone_jsonb, phone_invalid, company_id, sales_id",
    )
    .eq("id", contactId)
    .maybeSingle();
  if (!contact)
    return json(404, { code: "not_found", message: "Lead not found" });
  if (!sale.administrator && contact.sales_id !== sale.id) {
    return json(403, {
      code: "not_owner",
      message: "Only the lead's owner or an admin can send a contract",
    });
  }
  const email = leadEmail(contact);
  if (!email)
    return json(422, {
      code: "no_email",
      message: "This lead has no valid email address",
    });

  const { data: company } = contact.company_id
    ? await db
        .from("companies")
        .select("name, address, city, state_abbr, zipcode, country")
        .eq("id", contact.company_id)
        .maybeSingle()
    : { data: null };

  // Reserve the lead first: the partial unique index allows one active contract per lead.
  const { data: row, error: insErr } = await db
    .from("contract_submissions")
    .insert({
      contact_id: contact.id,
      lead_name: leadName(contact),
      lead_email: email,
      docuseal_template_id: s.template_id,
      status: "sending",
      sent_by_sales_id: sale.id,
      signing_order: s.signing_order,
    })
    .select("id")
    .single();
  if (insErr) {
    if (insErr.code === "23505") {
      return json(409, {
        code: "in_progress",
        message: "A contract is already in progress for this lead",
      });
    }
    console.error("contract insert", insErr);
    return json(500, {
      code: "db_error",
      message: "Could not start the contract",
    });
  }

  const fail = async (status: number, code: string, message: string) => {
    await db
      .from("contract_submissions")
      .update({
        status: "failed",
        error: trunc(message),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    await db.from("contract_events").insert({
      contract_id: row.id,
      contact_id: contact.id,
      event: "failed",
      actor_sales_id: sale.id,
      detail: trunc(message, 200),
    });
    return json(status, { code, message });
  };

  let resp;
  try {
    const payload = buildSubmissionBody(s, contact, company, {
      contractId: row.id,
      paymentOption: opts.paymentOption,
      effectiveDate: opts.effectiveDate,
    });
    resp = await docuseal(s, "/api/submissions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  } catch (e) {
    console.error("docuseal call failed", String(e));
    return await fail(
      502,
      "docuseal_unreachable",
      "The signing server could not be reached. Try again in a minute.",
    );
  }
  const created = Array.isArray(resp.body) ? resp.body : resp.body?.submitters;
  const submissionId =
    created?.[0]?.submission_id ?? created?.[0]?.submission?.id;
  if (!resp.ok || !submissionId) {
    console.error(
      "docuseal rejected",
      resp.status,
      trunc(JSON.stringify(resp.body)),
    );
    return await fail(
      502,
      "docuseal_rejected",
      `The signing server refused the contract (${resp.status}): ${trunc(resp.body?.error ?? "unknown error", 160)}`,
    );
  }

  const base = s.docuseal_base_url.replace(/\/+$/, "");
  await db
    .from("contract_submissions")
    .update({
      docuseal_submission_id: submissionId,
      status: "sent",
      submission_url: `${base}/submissions/${submissionId}`,
      terms: {
        plan: s.plan_name,
        fee: s.fee_text,
        term: s.term_text,
        payment_option: opts.paymentOption,
        effective_date: formatEffectiveDate(opts.effectiveDate),
        signing_order: s.signing_order,
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id);
  await db.from("contract_events").insert({
    contract_id: row.id,
    contact_id: contact.id,
    event: "sent",
    actor_sales_id: sale.id,
    detail:
      s.signing_order === "provider_first"
        ? "Sent to Gavriel first, then the lead"
        : "Sent to the lead first, then Gavriel",
    dedupe_key: `sent:${row.id}`,
  });
  return json(200, { ok: true, contract_id: row.id, status: "sent" });
}

async function contractLink(contractId: number, s: ContractSettings | null) {
  const { data: c } = await db
    .from("contract_submissions")
    .select(
      "id, status, docuseal_submission_id, signed_pdf_path, audit_pdf_path",
    )
    .eq("id", contractId)
    .maybeSingle();
  if (!c)
    return json(404, { code: "not_found", message: "Contract not found" });
  if (c.signed_pdf_path) {
    const { data: u } = await db.storage
      .from("contracts")
      .createSignedUrl(c.signed_pdf_path, 3600);
    const a = c.audit_pdf_path
      ? (
          await db.storage
            .from("contracts")
            .createSignedUrl(c.audit_pdf_path, 3600)
        ).data
      : null;
    if (u?.signedUrl)
      return json(200, {
        ok: true,
        url: u.signedUrl,
        audit_url: a?.signedUrl ?? null,
        source: "crm_copy",
      });
  }
  if (
    c.status === "completed" &&
    c.docuseal_submission_id &&
    s &&
    Deno.env.get("DOCUSEAL_API_TOKEN")
  ) {
    const r = await docuseal(s, `/api/submissions/${c.docuseal_submission_id}`);
    const url = r.body?.combined_document_url ?? r.body?.documents?.[0]?.url;
    if (r.ok && url)
      return json(200, {
        ok: true,
        url,
        audit_url: r.body?.audit_log_url ?? null,
        source: "docuseal",
      });
  }
  return json(404, {
    code: "no_document",
    message: "No signed document is available yet",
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
          const settings = await loadSettings();

          if (action === "link") {
            const id = Number(body?.contract_id);
            if (!Number.isInteger(id))
              return json(400, {
                code: "bad_request",
                message: "contract_id is required",
              });
            return await contractLink(id, settings);
          }
          if (action !== "send")
            return json(400, {
              code: "bad_request",
              message: "Unknown action",
            });

          if (!settings?.enabled) {
            return json(409, {
              code: "not_enabled",
              message: "Contract sending is not switched on yet",
            });
          }
          if (!Deno.env.get("DOCUSEAL_API_TOKEN") || !settings.template_id) {
            return json(503, {
              code: "not_configured",
              message: "The signing server is not connected yet",
            });
          }
          const contactId = Number(body?.contact_id);
          if (!Number.isInteger(contactId))
            return json(400, {
              code: "bad_request",
              message: "contact_id is required",
            });
          if (!isPaymentOption(body?.payment_option))
            return json(422, {
              code: "bad_payment_option",
              message: "Choose payment Option A or Option B",
            });
          const effectiveDate = formatEffectiveDate(
            String(body?.effective_date ?? ""),
          );
          if (!effectiveDate)
            return json(422, {
              code: "bad_effective_date",
              message: "Choose an effective date",
            });
          return await sendContract(sale, contactId, settings, {
            paymentOption: body.payment_option,
            effectiveDate: String(body.effective_date).trim(),
          });
        } catch (e) {
          console.error("docuseal-send error", String(e));
          return json(500, { code: "error", message: "Internal Server Error" });
        }
      }),
    ),
  ),
);
