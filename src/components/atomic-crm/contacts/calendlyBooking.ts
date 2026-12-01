/**
 * Calendly booking helpers for the contact/lead detail page.
 *
 * Event URL is the team's existing funnel link (quiz, landing, shortform,
 * website, and guide all use this same event). There is no per-agent
 * Calendly event recorded in the sales table or CRM; a mapping can be
 * added to CALENDLY_URL_BY_SALES_ID if one is recorded later.
 */
export const DEFAULT_CALENDLY_EVENT_URL =
  "https://calendly.com/ernestponz/30min";

/** Per-account-manager event URLs, keyed by sales.id. Empty until recorded. */
export const CALENDLY_URL_BY_SALES_ID: Record<number, string> = {};

export const CALENDLY_CONTACT_ID_PREFIX = "esy-contact-";

export const CALENDLY_WIDGET_SCRIPT =
  "https://assets.calendly.com/assets/external/widget.js";

export function encodeCrmContactId(id: number | string): string {
  return `${CALENDLY_CONTACT_ID_PREFIX}${id}`;
}

/**
 * Resolve a CRM contact id from Calendly tracking.
 * Only the explicit "esy-contact-<id>" (or "contact-<id>") token is accepted
 * so ordinary utm_content values (ad ids, campaign names) are never treated
 * as a contact id.
 */
export function contactIdFromCalendlyTracking(
  tracking: Record<string, unknown> | null | undefined,
): number | null {
  if (!tracking) return null;
  for (const key of ["salesforce_uuid", "utm_content"] as const) {
    const raw = String(tracking[key] ?? "").trim();
    if (!raw) continue;
    const match = raw.match(/^(?:esy-)?contact-(\d+)$/i);
    if (!match) continue;
    const id = Number(match[1]);
    if (Number.isSafeInteger(id) && id > 0) return id;
  }
  return null;
}

export function calendlyEventUrlForSalesId(salesId?: number | null): string {
  if (salesId != null && CALENDLY_URL_BY_SALES_ID[salesId]) {
    return CALENDLY_URL_BY_SALES_ID[salesId];
  }
  return DEFAULT_CALENDLY_EVENT_URL;
}

export function primaryContactEmail(emailJsonb: unknown): string {
  if (!Array.isArray(emailJsonb)) return "";
  const entries = emailJsonb.filter(
    (entry): entry is { email: string; type?: string } =>
      !!entry &&
      typeof entry === "object" &&
      typeof (entry as { email?: unknown }).email === "string" &&
      Boolean((entry as { email: string }).email),
  );
  const work = entries.find((entry) => entry.type === "Work");
  return (work ?? entries[0])?.email ?? "";
}

export function contactDisplayName(contact: {
  first_name?: string | null;
  last_name?: string | null;
}): string {
  return [contact.first_name, contact.last_name]
    .filter(Boolean)
    .join(" ")
    .trim();
}

export function buildCalendlyEmbedUrl(opts: {
  contactId: number | string;
  name?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  salesId?: number | null;
  eventUrl?: string;
}): string {
  const base = (
    opts.eventUrl ?? calendlyEventUrlForSalesId(opts.salesId)
  ).replace(/\/$/, "");
  const trackingId = encodeCrmContactId(opts.contactId);
  const params = new URLSearchParams();
  params.set("hide_gdpr_banner", "1");
  if (opts.name) params.set("name", opts.name);
  if (opts.firstName) params.set("first_name", opts.firstName);
  if (opts.lastName) params.set("last_name", opts.lastName);
  if (opts.email) params.set("email", opts.email);
  params.set("salesforce_uuid", trackingId);
  params.set("utm_source", "crm");
  params.set("utm_medium", "lead-page");
  params.set("utm_content", trackingId);
  // Use %20 for spaces. URLSearchParams uses +, and Calendly's embed
  // re-encodes + as %2B, which would prefill literal plus signs.
  return `${base}?${params.toString().replace(/\+/g, "%20")}`;
}
