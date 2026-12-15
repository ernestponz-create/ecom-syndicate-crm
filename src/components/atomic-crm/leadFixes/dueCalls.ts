// Dashboard "Calls due" card (MOCKUP, not live): counts leads whose next call-cadence attempt is due now.
// Pure functions so they can be tested. The cadence, due days and overdue flags come from buildTimeline (the lead
// page call timeline), and the exclusions and "callable right now" checks match the Next touch card (nextTouch.ts).
// Days are counted on the America/New_York calendar.

import { buildTimeline, etDayNumber, type TimelineCall } from "./callTimeline";
import { getLeadLocalTime } from "./phoneTimezone";
import { isFormLead, type NextTouchLead } from "./nextTouch";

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

export type DueExclusion =
  | "not_form_lead"
  | "dnc"
  | "no_phone"
  | "invalid_phone"
  | "booked"
  | "finished"
  | "no_fill_time"
  | "not_due_yet";

export type DueEval = { due: DueCall | null; excluded?: DueExclusion };

/** Evaluate one lead: is its next cadence attempt due now? */
export const evaluateDueCall = (
  lead: DueLead,
  callsIn: TimelineCall[],
  booked: boolean,
  now: Date = new Date(),
): DueEval => {
  if (!isFormLead(lead)) return { due: null, excluded: "not_form_lead" };
  if (lead.status === "dnc") return { due: null, excluded: "dnc" };
  if (!lead.phone) return { due: null, excluded: "no_phone" };
  if (lead.phone_invalid) return { due: null, excluded: "invalid_phone" };
  if (booked) return { due: null, excluded: "booked" };

  const calls = [...callsIn].sort(
    (a, b) => new Date(a.called_at).getTime() - new Date(b.called_at).getTime(),
  );
  if (calls.length >= 6) return { due: null, excluded: "finished" };

  const fill = (lead.submitted_at ?? lead.first_seen) as string;
  if (!fill) return { due: null, excluded: "no_fill_time" };
  const tl = buildTimeline(fill, calls, now);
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
  if (!dueReached) return { due: null, excluded: "not_due_yet" };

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
        ? "Outside 8 AM-8 PM lead time"
        : "Lead time zone unknown";
  else if (last != null && now.getTime() - last < 4 * HOUR)
    notCallableReason = "Called less than 4 h ago";
  else if (week >= 3) notCallableReason = "3 calls already this week";

  let reason: string;
  if (next.n === 1) {
    reason = next.overdue
      ? "New lead · call now"
      : "New lead · call within 5 min";
  } else if (next.overdue) {
    reason = "Attempt " + next.n + " · overdue (was due " + next.dateLabel + ")";
  } else if (dueDay === today) {
    reason = "Attempt " + next.n + " · due today";
  } else {
    reason = "Attempt " + next.n + " · due " + next.dateLabel;
  }

  return {
    due: {
      lead,
      attempt: next.n,
      overdue: next.overdue,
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
): DueCall[] => {
  const out: (DueCall & { fill: number })[] = [];
  for (const lead of leads) {
    const r = evaluateDueCall(
      lead,
      callsByContact.get(String(lead.id)) ?? [],
      bookedIds.has(String(lead.id)),
      now,
    );
    if (r.due)
      out.push({
        ...r.due,
        fill: new Date((lead.submitted_at ?? lead.first_seen) as string).getTime(),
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
