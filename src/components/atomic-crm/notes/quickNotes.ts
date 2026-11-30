/** Call dispositions for the Quick notes dropdown on a lead page. */
export const CALL_DISPOSITIONS = [
  "No answer",
  "Left voicemail",
  "Busy, call back",
  "Wrong number",
  "Number not in service",
  "Spoke, interested, send info",
  "Spoke, not interested",
  "Call back later (asked for a time)",
  "Booked a call or meeting",
  "Meeting completed",
  "Sale / Closed won",
  "Not qualified (budget or ad spend)",
  "Already working with another agency",
  "Do not call",
] as const;

export type CallDisposition = (typeof CALL_DISPOSITIONS)[number];
