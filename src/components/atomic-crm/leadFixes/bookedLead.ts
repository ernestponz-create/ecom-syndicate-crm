// Shared "has this lead booked a call/meeting?" check, used by the call timeline (and meant to be reused
// by other lead cards such as Next touch, so every card treats the same leads as booked).
//
// A lead counts as booked when any of these is true (read live from the database, nothing stored):
// - it has the "Booked meeting" or "Meeting completed" journey tag,
// - it has a meeting record that is not canceled (the Meetings tab lists these),
// - a rep logged a "Booked" call outcome for it (which moves the lead to Call booked).

export const BOOKED_TAG_NAMES = ["Booked meeting", "Meeting completed"];

export type BookedMeeting = {
  status?: string | null;
  start_time?: string | null;
  created_at?: string | null;
};

export type BookedOutcome = {
  outcome?: string | null;
  meeting_at?: string | null;
  created_at?: string | null;
};

export type BookedCheckInput = {
  /** The contact's tag ids. */
  tagIds?: (number | string)[] | null;
  /** All tags (id + name), to resolve the ids. */
  tags?: { id: number | string; name: string }[] | null;
  meetings?: BookedMeeting[] | null;
  outcomes?: BookedOutcome[] | null;
};

export type BookedInfo = {
  booked: boolean;
  /** Meeting start time (ISO) when known. */
  meetingAt: string | null;
  /** When the booking was made (ISO) when known. */
  bookedAt: string | null;
};

const ms = (iso?: string | null) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? null : t;
};

export const checkBookedLead = (input: BookedCheckInput): BookedInfo => {
  const ids = new Set((input.tagIds ?? []).map(String));
  const hasTag = (input.tags ?? []).some(
    (t) => BOOKED_TAG_NAMES.includes(t.name) && ids.has(String(t.id)),
  );
  const meetings = (input.meetings ?? []).filter(
    (m) => m.status !== "canceled" && m.status !== "rescheduled",
  );
  const outcomes = (input.outcomes ?? []).filter((o) => o.outcome === "booked");
  const booked = hasTag || meetings.length > 0 || outcomes.length > 0;

  // Meeting time: the latest booked meeting start (a rescheduled booking replaces the old one).
  const starts = [
    ...meetings.map((m) => m.start_time),
    ...outcomes.map((o) => o.meeting_at),
  ]
    .filter((s): s is string => ms(s) != null)
    .sort((a, b) => (ms(b) as number) - (ms(a) as number));
  const made = [
    ...meetings.map((m) => m.created_at),
    ...outcomes.map((o) => o.created_at),
  ]
    .filter((s): s is string => ms(s) != null)
    .sort((a, b) => (ms(a) as number) - (ms(b) as number));
  return {
    booked,
    meetingAt: starts[0] ?? null,
    bookedAt: made[0] ?? null,
  };
};

export const isBookedLead = (input: BookedCheckInput): boolean =>
  checkBookedLead(input).booked;
