// Call cadence timing report (admin-only), 2026-12-16. Pure functions: turns the raw CRM rows from
// call_cadence_timing_data() into one row per lead with the six cadence attempts, each marked exactly as the
// lead page call timeline marks it (buildTimeline), plus the minutes early / late.
// Days are America/New_York calendar days. Windows (same as callTimeline.ts addTiming):
// - Attempt 1: form fill (or post time) until 5 min later.
// - Attempt 2: from 4 h after attempt 1 until the end of the ET day that time falls on.
// - Attempts 3-6: the scheduled ET days (Day 1, Day 7, Day 9-10, Day 13-14), moved later if the previous
//   attempt came after the window started.

import {
  buildTimeline,
  etDayNumber,
  type TimelineCall,
} from "../leadFixes/callTimeline";
import { checkBookedLead } from "../leadFixes/bookedLead";

import { tx, dateLocale } from "@/components/atomic-crm/i18n/tx";

const MIN = 60_000;
const HOUR = 60 * MIN;
const PLAN: [number, number][] = [
  [0, 0],
  [0, 0],
  [1, 1],
  [7, 7],
  [9, 10],
  [13, 14],
];

export type ReportContact = {
  id: number;
  first_name: string | null;
  last_name: string | null;
  status: string | null;
  sales_id: number | null;
  submitted_at: string | null;
  first_seen: string | null;
  lead_source: string | null;
  tags: (number | string)[] | null;
  phone_invalid: boolean | null;
};
export type ReportCall = {
  id: number;
  contact_id: number;
  sales_id: number | null;
  result: string;
  called_at: string;
};
export type ReportOutcome = {
  id: number;
  contact_id: number;
  outcome: string | null;
  meeting_at: string | null;
  created_at: string | null;
};
export type ReportMeeting = {
  contact_id: number;
  status: string | null;
  start_time: string | null;
  created_at: string | null;
};
export type ReportData = {
  contacts: ReportContact[];
  calls: ReportCall[];
  outcomes: ReportOutcome[];
  meetings: ReportMeeting[];
  tags: { id: number; name: string }[];
  sales: { id: number; first_name: string | null; last_name: string | null }[];
};

export type AttemptKind =
  | "ontime"
  | "late"
  | "early"
  | "toosoon"
  | "overdue"
  | "upcoming"
  | "notneeded"
  | "invalid"
  | "dnc"
  | "stopped";

export type ReportAttempt = {
  n: number;
  kind: AttemptKind;
  /** Minutes early / late / overdue / short of 4 h (too soon); for on time, minutes after the window opened. */
  minutes?: number;
  calledAt?: string;
  result?: string;
  /** Who logged the call, when it was not the assigned agent. */
  loggedBy?: string;
  /** Due date label for pending attempts, e.g. "Thu, Dec 17" or "Dec 24–25". */
  dueLabel?: string;
  crmLabel?: string;
};

export type ReportLead = {
  id: number;
  name: string;
  agent: string;
  agentId: number | null;
  status: string | null;
  booked: boolean;
  invalid: boolean;
  /** Post time (submitted_at for form leads, first_seen for purchased-list leads). */
  postAt: string;
  /** Post day, New York calendar, "YYYY-MM-DD". */
  postDay: string;
  calls: number;
  extraCalls: number;
  attempts: ReportAttempt[];
  /** The cadence stopped at a "Next steps confirmed" call (Gavriel, 2026-12-16). */
  stoppedNextSteps: boolean;
  /** Resolved current next-step time (task due time preferred), filled in by the report page. */
  nextStepAt?: string | null;
};

const RESULT_LABEL: Record<string, string> = {
  reached: tx("Reached"),
  voicemail: tx("Voicemail left"),
  no_answer: tx("No answer"),
  invalid: tx("Invalid number"),
  next_steps_confirmed: tx("Next steps confirmed"),
};

const etOffsetMs = (t: number) => {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(t));
  const g = (k: string) => Number(p.find((x) => x.type === k)?.value);
  return (
    Date.UTC(
      g("year"),
      g("month") - 1,
      g("day"),
      g("hour"),
      g("minute"),
      g("second"),
    ) -
    Math.floor(t / 1000) * 1000
  );
};

/** UTC instant of midnight New York time at the start of an ET day number (see etDayNumber). */
export const etMidnight = (dayNum: number): number => {
  let g = dayNum * 86_400_000;
  g = dayNum * 86_400_000 - etOffsetMs(g);
  g = dayNum * 86_400_000 - etOffsetMs(g);
  return g;
};

export const etYmd = (iso: string | Date): string =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

export const fmtEt = (iso: string | Date): string =>
  new Date(iso).toLocaleString(dateLocale(), {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " ET";

export const buildReport = (
  data: ReportData,
  now: Date = new Date(),
): ReportLead[] => {
  const fullName = (f: string | null, l: string | null) =>
    ((f ?? "") + " " + (l ?? "")).trim();
  const salesName = (id: number | null | undefined) => {
    const s = data.sales.find((x) => x.id === id);
    return s
      ? fullName(s.first_name, s.last_name) || tx("Unnamed")
      : tx("Unassigned");
  };
  const out: ReportLead[] = [];
  for (const c of [...data.contacts].sort((a, b) => a.id - b.id)) {
    const rawName = fullName(c.first_name, c.last_name);
    if (/^TEST/i.test(rawName)) continue;
    const name = rawName.replace(/\s+-\s*$/, "").trim() || rawName;
    const lc = data.calls
      .filter((r) => r.contact_id === c.id)
      .sort(
        (a, b) =>
          new Date(a.called_at).getTime() - new Date(b.called_at).getTime(),
      );
    const formLead = !!c.lead_source || !!c.submitted_at;
    const postAt =
      (formLead ? (c.submitted_at ?? c.first_seen) : c.first_seen) ??
      c.submitted_at;
    if (!postAt) continue;
    if (!lc.length && c.phone_invalid) continue;
    const outcomes = data.outcomes.filter((o) => o.contact_id === c.id);
    const booked = checkBookedLead({
      tagIds: c.tags,
      tags: data.tags,
      meetings: data.meetings.filter((m) => m.contact_id === c.id),
      outcomes: outcomes.filter((o) => o.outcome === "booked"),
    });
    const calls: TimelineCall[] = lc.map((r) => ({
      id: r.id,
      result: r.result,
      called_at: new Date(r.called_at).toISOString(),
    }));
    const tl = buildTimeline(
      postAt,
      calls,
      now,
      { booked: booked.booked, meetingAt: booked.meetingAt },
      !formLead,
    );
    const fill = new Date(postAt);
    const day0 = etDayNumber(fill);
    let prevDay = day0;
    let prevAt: number | null = null;
    const attempts: ReportAttempt[] = tl.rows.map((row, i) => {
      const n = row.n;
      const [from, to] = PLAN[i];
      let lo = day0 + from;
      let hi = day0 + to;
      if (n === 2 && prevAt != null) {
        lo = hi = etDayNumber(new Date(prevAt + 4 * HOUR));
      } else if (n >= 3) {
        lo = Math.max(lo, prevDay + 1);
      }
      hi = Math.max(hi, lo);
      const open =
        n === 1
          ? fill.getTime()
          : n === 2
            ? prevAt != null
              ? prevAt + 4 * HOUR
              : null
            : etMidnight(lo);
      const close = n === 1 ? fill.getTime() + 5 * MIN : etMidnight(hi + 1);
      const label = row.timing?.label;
      const a: ReportAttempt = { n, kind: "upcoming", crmLabel: label };

      if (row.state === "done") {
        const cr = lc[i];
        const at = new Date(row.calledAt as string).getTime();
        a.calledAt = cr.called_at;
        a.result = RESULT_LABEL[cr.result] ?? cr.result;
        if (cr.sales_id != null && cr.sales_id !== c.sales_id)
          a.loggedBy = salesName(cr.sales_id);
        if (label === "On time") {
          a.kind = "ontime";
          a.minutes =
            n === 1
              ? Math.max(0, Math.round((at - fill.getTime()) / MIN))
              : open != null
                ? Math.max(0, Math.round((at - open) / MIN))
                : 0;
        } else if (label === "Late") {
          a.kind = "late";
          a.minutes = Math.max(1, Math.round((at - close) / MIN));
        } else if (label === "Early") {
          a.kind = "early";
          a.minutes = Math.max(
            1,
            Math.round(((open ?? etMidnight(lo)) - at) / MIN),
          );
        } else if (label === "Too soon") {
          a.kind = "toosoon";
          a.minutes = Math.max(
            1,
            Math.round(((prevAt as number) + 4 * HOUR - at) / MIN),
          );
        } else {
          a.kind = "ontime";
        }
        prevDay = etDayNumber(new Date(at));
        prevAt = at;
        return a;
      }

      a.dueLabel = row.dateLabel;
      if (row.notNeeded) a.kind = "notneeded";
      else if (c.phone_invalid) a.kind = "invalid";
      else if (c.status === "dnc") a.kind = "dnc";
      else if (label === "Missed / overdue") {
        a.kind = "overdue";
        a.minutes = Math.max(1, Math.round((now.getTime() - close) / MIN));
      } else a.kind = "upcoming";
      prevDay = lo;
      return a;
    });

    if (tl.stoppedNextSteps) {
      // Stop at the "Next steps confirmed" attempt: later columns are "Cadence stopped", never future attempts.
      for (let n = attempts.length + 1; n <= 6; n++)
        attempts.push({ n, kind: "stopped" });
    }

    out.push({
      stoppedNextSteps: tl.stoppedNextSteps,
      id: c.id,
      name,
      agent: c.sales_id ? salesName(c.sales_id) : "Unassigned",
      agentId: c.sales_id,
      status: c.status,
      booked: booked.booked,
      invalid: !!c.phone_invalid,
      postAt,
      postDay: etYmd(postAt),
      calls: lc.length,
      extraCalls: tl.extraCalls,
      attempts,
    });
  }
  return out;
};
