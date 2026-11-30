// Ad tracking fields stored on contacts. Visible only to CRM administrators.
export const AD_TRACKING_FIELDS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "first_touch",
  "last_touch",
  "meta_lead_id",
  "fbc",
  "fbp",
] as const;

export type AdTrackingField = (typeof AD_TRACKING_FIELDS)[number];

export const stripAdTracking = <T extends Record<string, unknown>>(
  data: T,
): T => {
  const next = { ...data };
  for (const key of AD_TRACKING_FIELDS) {
    delete next[key];
  }
  return next;
};

export const mergeAdTrackingRows = <T extends { id?: unknown }>(
  records: T[],
  adRows: Array<Record<string, unknown> & { id?: unknown }>,
): T[] => {
  if (!adRows.length) return records;
  const byId = new Map(adRows.map((row) => [row.id, row]));
  return records.map((record) => {
    const extra = byId.get(record.id);
    return extra ? { ...record, ...extra } : record;
  });
};
