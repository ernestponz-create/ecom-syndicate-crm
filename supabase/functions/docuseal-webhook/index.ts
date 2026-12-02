// DocuSeal -> CRM webhook receiver (contract status).
//
// DocuSeal (Settings > Webhooks) posts JSON { event_type, timestamp, data } with the custom header
//   X-CRM-Webhook-Secret: <DOCUSEAL_WEBHOOK_SECRET>
// Events used: form.completed (one party signed), form.declined, submission.completed, submission.expired.
// Updates public.contract_submissions + contract_events (shown on the lead page and the activity log) and, on
// completion, keeps a private copy of the signed PDF and audit log in the 'contracts' storage bucket.
// Unconfigured (no secret set): 503. Wrong secret: 401. Unknown submission: 200 {ignored:true} (no retry storm).
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import {
  CLIENT_ROLE,
  PROVIDER_ROLE,
  statusAfterSigned,
} from "../_shared/contractFields.ts";

const SECRET = Deno.env.get("DOCUSEAL_WEBHOOK_SECRET") ?? "";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const safeEqual = (a: string, b: string) => {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let r = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++)
    r |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return r === 0;
};

async function addEvent(
  row: any,
  event: string,
  detail: string | null,
  dedupe: string,
) {
  const { error } = await db.from("contract_events").insert({
    contract_id: row.id,
    contact_id: row.contact_id,
    event,
    detail,
    dedupe_key: dedupe,
  });
  if (error && error.code !== "23505") throw error;
}

async function archiveCopy(
  row: any,
  data: any,
): Promise<{ signed?: string; audit?: string; error?: string }> {
  const out: { signed?: string; audit?: string; error?: string } = {};
  const prefix = `${row.contact_id ?? "x"}/${row.docuseal_submission_id}`;
  const grab = async (url: string | null | undefined, path: string) => {
    if (!url) return undefined;
    const r = await fetch(url, { signal: AbortSignal.timeout(25_000) });
    if (!r.ok) throw new Error(`download ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    const { error } = await db.storage.from("contracts").upload(path, bytes, {
      contentType: "application/pdf",
      upsert: true,
    });
    if (error) throw error;
    return path;
  };
  try {
    out.signed = await grab(
      data.combined_document_url ?? data.documents?.[0]?.url,
      `${prefix}-signed.pdf`,
    );
    out.audit = await grab(data.audit_log_url, `${prefix}-audit-log.pdf`);
  } catch (e) {
    out.error = String(e).slice(0, 200);
  }
  return out;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST")
    return json(405, { message: "Method Not Allowed" });
  if (!SECRET)
    return json(503, {
      code: "not_configured",
      message: "Webhook secret is not set",
    });
  if (!safeEqual(req.headers.get("x-crm-webhook-secret") ?? "", SECRET)) {
    return json(401, { message: "Unauthorized" });
  }

  let payload: any;
  try {
    payload = await req.json();
  } catch {
    return json(400, { message: "Bad JSON" });
  }
  const type: string = payload?.event_type ?? "";
  const data = payload?.data ?? {};
  const submissionId = Number(
    type.startsWith("submission.")
      ? data.id
      : (data.submission_id ?? data.submission?.id),
  );
  if (!Number.isFinite(submissionId))
    return json(200, { ignored: true, reason: "no submission id" });

  try {
    const { data: row } = await db
      .from("contract_submissions")
      .select("*")
      .eq("docuseal_submission_id", submissionId)
      .maybeSingle();
    if (!row) return json(200, { ignored: true, reason: "unknown submission" });

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { updated_at: now };

    if (type === "form.completed") {
      const role: string = data.role ?? "";
      const at = data.completed_at ?? now;
      const isProvider = role === PROVIDER_ROLE;
      const isClient = role === CLIENT_ROLE;
      if (!isProvider && !isClient)
        return json(200, { ignored: true, reason: "unknown role" });
      if (isProvider) patch.provider_signed_at = row.provider_signed_at ?? at;
      else patch.lead_signed_at = row.lead_signed_at ?? at;
      const have = {
        provider: isProvider || !!row.provider_signed_at,
        lead: isClient || !!row.lead_signed_at,
      };
      if (!["declined", "expired"].includes(row.status))
        patch.status = statusAfterSigned(role, have);
      await addEvent(
        row,
        isProvider ? "provider_signed" : "lead_signed",
        isProvider ? "Gavriel signed" : "The lead signed",
        `form.completed:${submissionId}:${role}`,
      );
    } else if (type === "form.declined") {
      patch.status = "declined";
      patch.declined_at = data.declined_at ?? now;
      patch.decline_reason =
        String(data.decline_reason ?? "").slice(0, 500) || null;
      await addEvent(
        row,
        "declined",
        `${data.role === PROVIDER_ROLE ? "Gavriel" : "The lead"} declined${patch.decline_reason ? ": " + patch.decline_reason : ""}`,
        `form.declined:${submissionId}`,
      );
    } else if (type === "submission.expired") {
      if (row.status !== "completed") {
        patch.status = "expired";
        await addEvent(
          row,
          "expired",
          "The signing link expired before everyone signed",
          `submission.expired:${submissionId}`,
        );
      }
    } else if (type === "submission.completed") {
      patch.status = "completed";
      patch.completed_at = data.completed_at ?? now;
      const copy = await archiveCopy(row, data);
      if (copy.signed) patch.signed_pdf_path = copy.signed;
      if (copy.audit) patch.audit_pdf_path = copy.audit;
      if (copy.error) patch.error = `copy not saved: ${copy.error}`;
      await addEvent(
        row,
        "completed",
        "Everyone signed",
        `submission.completed:${submissionId}`,
      );
    } else {
      return json(200, { ignored: true, reason: `event ${type} not used` });
    }

    const { error } = await db
      .from("contract_submissions")
      .update(patch)
      .eq("id", row.id);
    if (error) throw error;
    return json(200, { ok: true, status: patch.status ?? row.status });
  } catch (e) {
    console.error("docuseal-webhook error", String(e));
    return json(500, { message: "Internal Server Error" });
  }
});
