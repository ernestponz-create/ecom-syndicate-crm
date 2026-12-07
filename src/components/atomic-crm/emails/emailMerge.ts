/**
 * Email template merge fields, shared by the lead-page Email dialog (preview) and the
 * email-send Edge Function (final render). Keep the two copies identical:
 *   src/components/atomic-crm/emails/emailMerge.ts
 *   supabase/functions/_shared/emailMerge.ts
 */
export const MERGE_FIELDS = [
  { key: "first_name", label: "Lead first name" },
  { key: "last_name", label: "Lead last name" },
  { key: "full_name", label: "Lead full name" },
  { key: "rep_name", label: "Your name" },
  { key: "rep_first_name", label: "Your first name" },
  { key: "rep_email", label: "Your email" },
  { key: "booking_link", label: "Booking link (Calendly)" },
  { key: "meeting_time", label: "Next meeting time" },
  { key: "meeting_link", label: "Next meeting join link" },
] as const;

export type MergeKey = (typeof MERGE_FIELDS)[number]["key"];
export type MergeValues = Partial<Record<MergeKey, string>>;

export type MergeContact = {
  first_name?: string | null;
  last_name?: string | null;
};
export type MergeSale = {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
};
export type MergeMeeting = {
  start_time?: string | null;
  invitee_timezone?: string | null;
  meeting_url?: string | null;
} | null;

const clean = (s?: string | null) => {
  const t = (s ?? "").trim();
  return t === "-" ? "" : t;
};

export function formatMeetingTime(m: MergeMeeting): string {
  if (!m?.start_time) return "";
  let tz = m.invitee_timezone || "America/New_York";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    tz = "America/New_York";
  }
  return new Date(m.start_time).toLocaleString("en-US", {
    timeZone: tz,
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function mergeValues(
  contact: MergeContact,
  sale: MergeSale,
  bookingLink: string,
  meeting: MergeMeeting = null,
): MergeValues {
  const first = clean(contact.first_name);
  const last = clean(contact.last_name);
  const repFirst = clean(sale.first_name);
  const repLast = clean(sale.last_name);
  return {
    first_name: first || "there",
    last_name: last,
    full_name: [first, last].filter(Boolean).join(" ") || "there",
    rep_name: [repFirst, repLast].filter(Boolean).join(" "),
    rep_first_name: repFirst,
    rep_email: clean(sale.email),
    booking_link: clean(bookingLink),
    meeting_time: formatMeetingTime(meeting),
    meeting_link: clean(meeting?.meeting_url),
  };
}

/** Replace {{field}} (spaces allowed inside the braces). Unknown fields are left as they are. */
export function renderMerge(text: string, values: MergeValues): string {
  return (text ?? "").replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (whole, key) => {
    const k = String(key).toLowerCase() as MergeKey;
    return k in values ? (values[k] ?? "") : whole;
  });
}

/** Merge fields still in the text after rendering (unknown names, or fields with no value). */
export function missingFields(text: string, values: MergeValues): string[] {
  const out = new Set<string>();
  for (const m of (text ?? "").matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)) {
    const k = m[1].toLowerCase() as MergeKey;
    if (!(k in values) || !values[k]) out.add(k);
  }
  return [...out];
}
