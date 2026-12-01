/**
 * Parse a CRM contact id from Calendly payload.tracking.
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
