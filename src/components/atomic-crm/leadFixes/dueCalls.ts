// Dashboard "Calls due" card: counts leads whose next call-cadence attempt is due now.
// Pure functions so they can be tested. The cadence, due days and overdue flags come from buildTimeline (the lead
// page call timeline), and the exclusions and "callable right now" checks match the Next touch card (nextTouch.ts).
// Days are counted on the America/New_York calendar.

import { buildTimeline, etDayNumber, type TimelineCall } from "./callTimeline";
import { getLeadLocalTime } from "./phoneTimezone";
import { isPurchasedListLead, type NextTouchLead } from "./nextTouch";

import { tx, dateLocale } from "@/components/atomic-crm/i18n/tx";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PLAN_FROM = [0, 0, 1, 7, 9, 13];

export type DueLead = NextTouchLead;

export type DueCall = {
  lead: DueLead;
  /** Next attempt number, 1-6. */
  attempt: number;
  /** True when the timeline marks the next attempt "Missed / overdue" (its window has passed). */
  overdue: boolean;
  /** Callable right now: 8 AM-8 PM lead local time, 4 h+ since last attempt, under 3 calls in 7 days. */
  callableNow: boolean;
  /** Why it is not callable right now, when it is not. */
  notCallableReason?: string;
  reason: string;
  dueDay: number;
};

/** A logged call outcome (call_outcomes): booked / call_back / not_interested / wrong_number. */
export type DueOutcome = {
  outcome?: string | null;
  callback_at?: string | null;
  created_at?: string | null;
};

/**
 * Gavriel, 2026-12-15: leave out leads marked "Not interested", judged by the latest outcome/result. The lead
 * counts as not interested when its latest "Not interested" outcome is newer than any later sign of interest:
 * a later "Next steps agreed" (next_steps_confirmed), "Call back" or "Booked".
 */
export const isNotInterested = (
  calls: TimelineCall[],
  outcomes: DueOutcome[],
): boolean => {
  const t = (iso?: string | null) => (iso ? Date.parse(iso) : NaN);
  const ni = outcomes
    .filter((o) => o.outcome === "not_interested")
    .map((o) => t(o.created_at))
    .filter((x) => !Number.isNaN(x));
  if (!ni.length) return false;
  const lastNi = Math.max(...ni);
  const interest = [
    ...calls
      .filter((c) => c.result === "next_steps_confirmed")
      .map((c) => t(c.called_at)),
    ...outcomes
      .filter((o) => o.outcome === "call_back" || o.outcome === "booked")
      .map((o) => t(o.created_at)),
  ].filter((x) => !Number.isNaN(x) && x > lastNi);
  return interest.length === 0;
};

/**
 * Gavriel, 2026-12-15: a lead with a scheduled "Call back" time counts as due only once that time has arrived.
 * Returns the scheduled time of the latest "Call back" outcome when it has a time and no call was logged after
 * that time (once the rep calls back, the normal cadence applies again); otherwise null.
 */
export const pendingCallbackAt = (
  calls: TimelineCall[],
  outcomes: DueOutcome[],
): number | null => {
  const cbs = outcomes
    .filter((o) => o.outcome === "call_back")
    .sort(
      (a, b) => Date.parse(a.created_at ?? "") - Date.parse(b.created_at ?? ""),
    );
  const last = cbs[cbs.length - 1];
  if (!last?.callback_at) return null;
  const at = Date.parse(last.callback_at);
  if (Number.isNaN(at)) return null;
  const scheduledAt = Date.parse(last.created_at ?? "");
  // A newer outcome (booked / not interested) replaces the call back.
  const newer = outcomes.some(
    (o) =>
      o !== last &&
      Date.parse(o.created_at ?? "") > scheduledAt &&
      o.outcome !== "call_back",
  );
  if (newer) return null;
  const calledAfter = calls.some((c) => Date.parse(c.called_at) >= at);
  return calledAfter ? null : at;
};

export type DueExclusion =
  | "dnc"
  | "no_phone"
  | "invalid_phone"
  | "booked"
  | "finished"
  | "no_fill_time"
  | "not_due_yet"
  | "not_interested"
  | "callback_later";

export type DueEval = { due: DueCall | null; excluded?: DueExclusion };

/** Evaluate one lead: is its next cadence attempt due now? */
export const evaluateDueCall = (
  lead: DueLead,
  callsIn: TimelineCall[],
  booked: boolean,
  now: Date = new Date(),
  outcomes: DueOutcome[] = [],
): DueEval => {
  if (lead.status === "dnc") return { due: null, excluded: "dnc" };
  if (!lead.phone) return { due: null, excluded: "no_phone" };
  if (lead.phone_invalid) return { due: null, excluded: "invalid_phone" };
  if (booked) return { due: null, excluded: "booked" };
  if (isNotInterested(callsIn ?? [], outcomes))
    return { due: null, excluded: "not_interested" };

  const calls = [...callsIn].sort(
    (a, b) => new Date(a.called_at).getTime() - new Date(b.called_at).getTime(),
  );
  if (calls.length >= 6) return { due: null, excluded: "finished" };

  const fill = (lead.submitted_at ?? lead.first_seen) as string;
  if (!fill) return { due: null, excluded: "no_fill_time" };
  const tl = buildTimeline(fill, calls, now, null, isPurchasedListLead(lead));
  const next = tl.rows.find((r) => r.isNext);
  if (!next) return { due: null, excluded: "finished" };

  const today = etDayNumber(now);
  const day0 = etDayNumber(new Date(fill));
  let dueDay: number;
  let dueReached: boolean;
  if (next.n === 1) {
    dueDay = day0;
    dueReached = true;
  } else if (next.n === 2) {
    const ready = new Date(calls[0].called_at).getTime() + 4 * HOUR;
    dueDay = etDayNumber(new Date(ready));
    dueReached = now.getTime() >= ready;
  } else {
    const m = next.dayLabel.match(/Day (\d+)/);
    dueDay = m ? day0 + Number(m[1]) : day0 + PLAN_FROM[next.n - 1];
    dueReached = today >= dueDay;
  }
  const cb = pendingCallbackAt(calls, outcomes);
  let callbackDue = false;
  if (cb != null) {
    if (now.getTime() < cb) return { due: null, excluded: "callback_later" };
    callbackDue = true; // the scheduled call-back time has arrived: due, even if the cadence window is later
  } else if (!dueReached) return { due: null, excluded: "not_due_yet" };

  // Callable right now (same three checks as Next touch).
  let notCallableReason: string | undefined;
  const lt = getLeadLocalTime(lead.phone, now);
  const last = calls.length
    ? new Date(calls[calls.length - 1].called_at).getTime()
    : null;
  const week = calls.filter(
    (c) => now.getTime() - new Date(c.called_at).getTime() < 7 * DAY,
  ).length;
  if (lt.withinCallHours !== true)
    notCallableReason =
      lt.withinCallHours === false
        ? tx("Outside 8 AM-8 PM lead time")
        : tx("Lead time zone unknown");
  else if (last != null && now.getTime() - last < 4 * HOUR)
    notCallableReason = tx("Called less than 4 h ago");
  else if (week >= 3) notCallableReason = tx("3 calls already this week");

  let reason: string;
  const overdue = callbackDue ? false : next.overdue;
  if (callbackDue) {
    reason =
      tx("Call back · scheduled") +
      " " +
      new Date(cb as number).toLocaleString(dateLocale(), {
        timeZone: "America/New_York",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }) +
      " ET";
  } else if (next.n === 1) {
    reason = next.overdue
      ? tx("New lead · call now")
      : tx("New lead · call within 5 min");
  } else if (next.overdue) {
    reason = tx("Attempt %{0} · overdue (was due %{1})", {
      0: next.n,
      1: next.dateLabel,
    });
  } else if (dueDay === today) {
    reason = tx("Attempt %{0} · due today", { 0: next.n });
  } else {
    reason = tx("Attempt %{0} · due %{1}", { 0: next.n, 1: next.dateLabel });
  }

  return {
    due: {
      lead,
      attempt: next.n,
      overdue,
      callableNow: !notCallableReason,
      notCallableReason,
      reason,
      dueDay,
    },
  };
};

/** All leads whose next cadence attempt is due now, sorted like Next touch (new leads, most overdue, oldest). */
export const listDueCalls = (
  leads: DueLead[],
  callsByContact: Map<string, TimelineCall[]>,
  bookedIds: Set<string>,
  now: Date = new Date(),
  outcomesByContact: Map<string, DueOutcome[]> = new Map(),
): DueCall[] => {
  const out: (DueCall & { fill: number })[] = [];
  for (const lead of leads) {
    const r = evaluateDueCall(
      lead,
      callsByContact.get(String(lead.id)) ?? [],
      bookedIds.has(String(lead.id)),
      now,
      outcomesByContact.get(String(lead.id)) ?? [],
    );
    if (r.due)
      out.push({
        ...r.due,
        fill: new Date(
          (lead.submitted_at ?? lead.first_seen) as string,
        ).getTime(),
      });
  }
  out.sort(
    (a, b) =>
      (a.attempt === 1 ? 0 : 1) - (b.attempt === 1 ? 0 : 1) ||
      a.dueDay - b.dueDay ||
      a.fill - b.fill,
  );
  return out.map(({ fill: _f, ...d }) => d);
};
