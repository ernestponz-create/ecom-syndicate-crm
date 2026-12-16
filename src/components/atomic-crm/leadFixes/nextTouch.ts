// "Next touch" card on the Contacts list: picks the ONE lead to call next.
// Pure functions so they can be tested. The cadence and due days come from buildTimeline (the lead page call
// timeline), so "Next due" on the card always matches the timeline. Days are counted on the America/New_York calendar.

import { buildTimeline, etDayNumber, type TimelineCall } from "./callTimeline";
import { getLeadLocalTime } from "./phoneTimezone";

import { tx } from "@/components/atomic-crm/i18n/tx";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type NextTouchLead = {
  id: number | string;
  first_name?: string | null;
  last_name?: string | null;
  status?: string | null;
  sales_id?: number | null;
  lead_source?: string | null;
  submitted_at?: string | null;
  first_seen?: string | null;
  phone?: string | null;
  phone_invalid?: boolean | null;
  tags?: (number | string)[] | null;
};

export type NextTouchPick = {
  lead: NextTouchLead;
  /** Next attempt number, 1-6. */
  attempt: number;
  /** Text of the reason tag, e.g. "Attempt 4 · due today" or "New lead · call now". */
  reason: string;
  /** True when the timeline shows the attempt as overdue (red tag). */
  overdue: boolean;
  /** Day number (New York) the attempt is due from; used for ordering. */
  dueDay: number;
};

/** A lead that came from a form (lead source, or a saved form-fill time). Purchased-list leads have neither. */
export const isFormLead = (l: NextTouchLead) =>
  !!l.lead_source || !!l.submitted_at;

/**
 * Gavriel, 2026-12-15: purchased-list leads are in the call cadence too, counted from the time the lead was posted
 * into the CRM (first_seen). Form leads keep submitted_at ?? first_seen.
 */
export const isPurchasedListLead = (l: NextTouchLead) => !isFormLead(l);

const PLAN_FROM = [0, 0, 1, 7, 9, 13];

/**
 * Pick the next lead to call, or null when nobody can be called right now.
 * leads: the candidate leads (already limited to the rep's own leads, or all assigned leads for an admin).
 * callsByContact: logged call results per contact id.
 * bookedIds: contact ids with the "Booked meeting" tag or a scheduled future meeting.
 */
export const pickNextTouch = (
  leads: NextTouchLead[],
  callsByContact: Map<string, TimelineCall[]>,
  bookedIds: Set<string>,
  bookedTagId: number | string | null,
  now: Date = new Date(),
): NextTouchPick | null => {
  const today = etDayNumber(now);
  const picks: (NextTouchPick & { fill: number })[] = [];

  for (const lead of leads) {
    if (lead.sales_id == null) continue;
    if (lead.status === "dnc") continue;
    if (!lead.phone || lead.phone_invalid) continue;
    if (bookedIds.has(String(lead.id))) continue;
    if (
      bookedTagId != null &&
      (lead.tags ?? []).some((t) => String(t) === String(bookedTagId))
    )
      continue;

    const calls = [...(callsByContact.get(String(lead.id)) ?? [])].sort(
      (a, b) =>
        new Date(a.called_at).getTime() - new Date(b.called_at).getTime(),
    );
    if (calls.length >= 6) continue;

    const fill = (lead.submitted_at ?? lead.first_seen) as string;
    if (!fill) continue;
    const tl = buildTimeline(fill, calls, now, null, isPurchasedListLead(lead));
    const next = tl.rows.find((r) => r.isNext);
    if (!next) continue;

    const day0 = etDayNumber(new Date(fill));
    let dueDay: number;
    let dueReached: boolean;
    if (next.n === 1) {
      // A new lead is due straight away (call within 5 minutes of the form fill, or of a purchased-list lead being posted).
      dueDay = day0;
      dueReached = true;
    } else if (next.n === 2) {
      const ready = new Date(calls[0].called_at).getTime() + 4 * HOUR;
      dueDay = etDayNumber(new Date(ready));
      dueReached = now.getTime() >= ready;
    } else {
      // Start of the planned window, moved later if the previous attempt happened late (same as the timeline).
      const m = next.dayLabel.match(/Day (\d+)/);
      dueDay = m ? day0 + Number(m[1]) : day0 + PLAN_FROM[next.n - 1];
      dueReached = today >= dueDay;
    }
    if (!dueReached) continue;

    // Callable right now: 8 AM to 8 PM in the lead's time, 4+ hours since the last call, fewer than 3 calls in 7 days.
    if (getLeadLocalTime(lead.phone, now).withinCallHours !== true) continue;
    const last = calls.length
      ? new Date(calls[calls.length - 1].called_at).getTime()
      : null;
    if (last != null && now.getTime() - last < 4 * HOUR) continue;
    const week = calls.filter(
      (c) => now.getTime() - new Date(c.called_at).getTime() < 7 * DAY,
    ).length;
    if (week >= 3) continue;

    let reason: string;
    if (next.n === 1) {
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

    picks.push({
      lead,
      attempt: next.n,
      reason,
      overdue: next.overdue,
      dueDay,
      fill: new Date(fill).getTime(),
    });
  }

  // Brand-new uncalled leads first, then the most overdue (earliest due day), then the oldest lead.
  picks.sort(
    (a, b) =>
      (a.attempt === 1 ? 0 : 1) - (b.attempt === 1 ? 0 : 1) ||
      a.dueDay - b.dueDay ||
      a.fill - b.fill,
  );
  const best = picks[0];
  if (!best) return null;
  const { fill: _fill, ...pick } = best;
  return pick;
};
