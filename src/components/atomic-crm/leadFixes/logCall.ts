// One "Log call" form (Gavriel, 2026-12-14). Pure helpers so the mapping can be unit tested.
//
// Step 1 "What happened?": No answer / Voicemail / Wrong or disconnected number / Reached.
//   Everything except Reached saves a call_results row right away.
// Step 2 (after Reached) "How did it end?": Booked / Call back / Next steps agreed / Not interested.
//   Saves ONE call_results row ('reached', or 'next_steps_confirmed' for Next steps agreed so the existing
//   Hot trigger fires) plus the outcome through record_call_outcome (booked, call_back, not_interested).

export const STEP1_OPTIONS = [
  { value: "no_answer", label: "No answer", hint: "Rang out, busy or hung up" },
  {
    value: "voicemail",
    label: "Voicemail",
    hint: "Left a message or went to voicemail",
  },
  {
    value: "invalid",
    label: "Wrong or disconnected number",
    hint: "Flags the number as invalid and takes it off the call list",
  },
  { value: "reached", label: "Reached", hint: "Spoke with the lead" },
] as const;
export type Step1Value = (typeof STEP1_OPTIONS)[number]["value"];

export const STEP2_OPTIONS = [
  {
    value: "booked",
    label: "Booked",
    hint: "Moves the lead to Call booked. Needs the meeting date and time",
  },
  {
    value: "call_back",
    label: "Call back",
    hint: "An optional time creates a call-back task",
  },
  {
    value: "next_steps",
    label: "Next steps agreed",
    hint: "The lead turns Hot. Needs the next step date and time",
  },
  {
    value: "not_interested",
    label: "Not interested",
    hint: "Moves the lead to Lost",
  },
] as const;
export type Step2Value = (typeof STEP2_OPTIONS)[number]["value"];

export type ResultValue =
  | "reached"
  | "voicemail"
  | "no_answer"
  | "invalid"
  | "next_steps_confirmed";

export type Step2Plan = {
  /** The call_results.result value to store. */
  result: "reached" | "next_steps_confirmed";
  /** The record_call_outcome outcome to send, or null when none is sent. */
  outcome: "booked" | "call_back" | "not_interested" | null;
  /** True when an outcome was picked but is not sent because call outcomes are switched off. */
  outcomeSkipped: boolean;
};

/**
 * Mapping used by step 2.
 *  - Booked / Call back / Not interested -> call_results 'reached' + record_call_outcome.
 *  - Next steps agreed -> call_results 'next_steps_confirmed' only (its trigger turns the lead Hot).
 *    There is no outcome row: record_call_outcome has no such outcome and the pending-outcomes
 *    queue (PendingOutcomesHost) hides a call the rep already answered with next_steps_confirmed.
 *  - Call outcomes switched off in the database -> only the call_results row is saved.
 */
export const step2Plan = (
  choice: Step2Value,
  outcomesOn: boolean,
): Step2Plan => {
  if (choice === "next_steps")
    return {
      result: "next_steps_confirmed",
      outcome: null,
      outcomeSkipped: false,
    };
  return {
    result: "reached",
    outcome: outcomesOn ? choice : null,
    outcomeSkipped: !outcomesOn,
  };
};

export const validateStep2 = (
  choice: Step2Value | null,
  meetingAt: string,
  nextStepAt = "",
): string | null => {
  if (!choice) return "Pick how the call ended";
  if (choice === "booked" && !meetingAt)
    return "Booked needs the meeting date and time";
  if (choice === "booked" && isNaN(new Date(meetingAt).getTime()))
    return "The meeting time is not a valid date";
  if (choice === "next_steps" && !nextStepAt)
    return "Next steps agreed needs the next step date and time";
  if (choice === "next_steps" && isNaN(new Date(nextStepAt).getTime()))
    return "The next step time is not a valid date";
  return null;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** A Date as the "YYYY-MM-DDTHH:MM" value a datetime-local input uses, in the browser's (the user's) time zone. */
export const toLocalInputValue = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Sensible default for the next step: tomorrow at 10:00 in the user's local time (the rep can change it). */
export const defaultNextStepAt = (now = new Date()): string => {
  const d = new Date(now.getTime());
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return toLocalInputValue(d);
};

/** The agreed next-step time shown in the lead's own time zone, or null when the zone is unknown. */
export const nextStepInLeadTime = (
  localValue: string,
  timeZone: string | null | undefined,
): string | null => {
  if (!localValue || !timeZone) return null;
  const d = new Date(localValue);
  if (isNaN(d.getTime())) return null;
  try {
    return d.toLocaleString("en-US", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch {
    return null;
  }
};

/** Note text when the outcome could not be applied (call outcomes switched off): keep what the rep chose. */
export const noteWithSkippedOutcome = (
  choice: Step2Value,
  meetingAt: string,
  note: string,
): string => {
  const label = STEP2_OPTIONS.find((o) => o.value === choice)?.label ?? choice;
  const when = choice === "booked" && meetingAt ? ` (${meetingAt})` : "";
  const tag = `[Outcome: ${label}${when}, not applied: call outcomes are switched off]`;
  return note.trim() ? `${tag} ${note.trim()}` : tag;
};

export type ExistingResult = { id: number; result: string };

/**
 * When step 2 is opened for an earlier PBX call (the pending-outcomes list), the rep may already have logged a
 * 'reached' result for it. Never add a second attempt for the same call: reuse that row.
 */
export const reuseExistingResult = (
  existing: ExistingResult[],
  wanted: "reached" | "next_steps_confirmed",
):
  | { action: "insert" }
  | { action: "skip" }
  | { action: "update"; id: number } => {
  if (existing.some((e) => e.result === wanted)) return { action: "skip" };
  if (
    wanted === "reached" &&
    existing.some((e) => e.result === "next_steps_confirmed")
  )
    return { action: "skip" };
  const reached = existing.find((e) => e.result === "reached");
  if (wanted === "next_steps_confirmed" && reached)
    return { action: "update", id: reached.id };
  return { action: "insert" };
};
