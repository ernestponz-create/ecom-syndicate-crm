// Call timeline for form-filled leads: turns the lead's logged calls into six attempts on the cadence
// (Day 0 within 5 min, Day 0 +4 h, Day 1, Day 7, Day 9-10, Day 13-14), then "Move to email follow-up".
// Pure functions so they can be tested; all days are counted on the America/New_York calendar.

export const TIMELINE_TZ = "America/New_York";
const MIN = 60_000;
const HOUR = 60 * MIN;

export type TimelineCall = {
  id: number | string;
  result: string;
  called_at: string;
};

export type AttemptStatus =
  | "reached"
  | "voicemail"
  | "no_answer"
  | "invalid"
  | "next_steps_confirmed";

export type TimelineRow = {
  n: number;
  state: "done" | "pending";
  status?: AttemptStatus;
  /** Actual call time (done rows). */
  calledAt?: string;
  /** "Day 0", "Day 9–10" */
  dayLabel: string;
  /** "Wed, Dec 9" or "Dec 18–19" */
  dateLabel: string;
  /** "10:27 AM ET" for done rows. */
  timeLabel?: string;
  /** Short plain-words hint for pending rows, e.g. "within 5 min of form fill". */
  hint?: string;
  isNext: boolean;
  overdue: boolean;
  /** Text of the dark "Next due" tag. */
  nextDueText?: string;
};

export type FirstCallCheck = {
  /** Minutes from form fill to attempt 1 (null when attempt 1 has not happened yet). */
  minutes: number | null;
  within: boolean;
  tone: "ok" | "late" | "very_late";
  text: string;
  detail: string;
};

export type Timeline = {
  rows: TimelineRow[];
  firstCall: FirstCallCheck | null;
  /** Calls logged after the sixth attempt. */
  extraCalls: number;
  /** True when all six attempts are done, so the email step is the next step. */
  emailNext: boolean;
};

const dtf = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TIMELINE_TZ, ...opts });
const ymdFmt = dtf({ year: "numeric", month: "2-digit", day: "2-digit" });

/** Calendar day (in New York) as a day number, so day differences ignore the time of day. */
export const etDayNumber = (d: Date): number => {
  const parts = ymdFmt.formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Math.round(
    Date.UTC(get("year"), get("month") - 1, get("day")) / 86_400_000,
  );
};

const dayNumberLabel = (dayNum: number) =>
  new Date(dayNum * 86_400_000 + 12 * HOUR).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const dayNumberShort = (dayNum: number) =>
  new Date(dayNum * 86_400_000 + 12 * HOUR).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });

export const fmtEtTime = (d: Date) =>
  dtf({ hour: "numeric", minute: "2-digit" }).format(d) + " ET";

/** "3 min", "1 h 20 min", "2 days 3 h" */
export const fmtGap = (ms: number): string => {
  const mins = Math.max(0, Math.round(ms / MIN));
  if (mins < 60) return mins + " min";
  const h = Math.floor(mins / 60);
  if (h < 24) return mins % 60 ? h + " h " + (mins % 60) + " min" : h + " h";
  const d = Math.floor(h / 24);
  return h % 24
    ? d + (d === 1 ? " day " : " days ") + (h % 24) + " h"
    : d + (d === 1 ? " day" : " days");
};

const STATUSES: AttemptStatus[] = [
  "reached",
  "voicemail",
  "no_answer",
  "invalid",
  "next_steps_confirmed",
];
const asStatus = (r: string): AttemptStatus =>
  (STATUSES as string[]).includes(r) ? (r as AttemptStatus) : "no_answer";

/** Planned day offsets (from the form-fill day) for each attempt: [first, last] day. */
const PLAN: [number, number][] = [
  [0, 0],
  [0, 0],
  [1, 1],
  [7, 7],
  [9, 10],
  [13, 14],
];

export const buildTimeline = (
  formFilledAt: string,
  callsIn: TimelineCall[],
  now: Date = new Date(),
): Timeline => {
  const fill = new Date(formFilledAt);
  const day0 = etDayNumber(fill);
  const today = etDayNumber(now);
  const calls = [...callsIn].sort(
    (a, b) => new Date(a.called_at).getTime() - new Date(b.called_at).getTime(),
  );

  // Day number (New York calendar) each attempt sits on: the actual call day for logged calls; for the
  // rest, the cadence day, but never earlier than the day after the previous attempt (so a lead that was
  // called late keeps a sensible order instead of showing an attempt due before the one already made).
  let prevDay = day0;
  const rows: TimelineRow[] = PLAN.map(([from, to], i) => {
    const n = i + 1;
    const call = calls[i];
    if (call) {
      const at = new Date(call.called_at);
      const dayNum = etDayNumber(at);
      prevDay = dayNum;
      return {
        n,
        state: "done",
        status: asStatus(call.result),
        calledAt: call.called_at,
        dayLabel: "Day " + Math.max(0, dayNum - day0),
        dateLabel: dayNumberLabel(dayNum),
        timeLabel: fmtEtTime(at),
        isNext: false,
        overdue: false,
      } as TimelineRow;
    }
    // Planned (pending) attempt.
    let lo = day0 + from;
    let hi = day0 + to;
    let hint: string | undefined;
    let dueAt: number | null = null; // ms: earliest time it is due
    if (n === 1) {
      hint = "within 5 min of form fill";
      dueAt = fill.getTime() + 5 * MIN;
    } else if (n === 2) {
      hint = "4+ hrs after attempt 1";
      const first = calls[0];
      if (first) {
        const ready = new Date(new Date(first.called_at).getTime() + 4 * HOUR);
        dueAt = ready.getTime();
        lo = hi = etDayNumber(ready);
      }
    } else {
      lo = Math.max(lo, prevDay + 1);
    }
    hi = Math.max(hi, lo);
    prevDay = lo;
    const dateLabel =
      lo === hi
        ? dayNumberLabel(lo)
        : dayNumberShort(lo) +
          "–" +
          dayNumberShort(hi).replace(/^[A-Za-z]+ /, "");
    const dayLabel =
      "Day " + (lo === hi ? lo - day0 : lo - day0 + "–" + (hi - day0));
    const overdue = n === 1 ? now.getTime() > (dueAt as number) : hi < today;
    return {
      n,
      state: "pending",
      dayLabel,
      dateLabel,
      hint,
      isNext: false,
      overdue,
      ...(dueAt != null ? { _dueAt: dueAt } : {}),
    } as TimelineRow;
  });

  const nextIdx = rows.findIndex((r) => r.state === "pending");
  if (nextIdx >= 0) {
    const r = rows[nextIdx] as TimelineRow & { _dueAt?: number };
    r.isNext = true;
    if (r.n === 1) {
      r.nextDueText = r.overdue
        ? "Next due: call now"
        : "Next due: by " + fmtEtTime(new Date(r._dueAt as number));
    } else if (r.overdue) {
      r.nextDueText = "Overdue: was due " + r.dateLabel;
    } else if (r.n === 2 && r._dueAt != null) {
      r.nextDueText =
        "Next due: " + r.dateLabel + ", after " + fmtEtTime(new Date(r._dueAt));
    } else {
      r.nextDueText = "Next due: " + r.dateLabel;
    }
  }
  rows.forEach((r) => delete (r as TimelineRow & { _dueAt?: number })._dueAt);

  let firstCall: FirstCallCheck | null = null;
  if (calls[0]) {
    const gap = new Date(calls[0].called_at).getTime() - fill.getTime();
    const minutes = Math.max(0, Math.round(gap / MIN));
    const within = gap <= 5 * MIN;
    firstCall = within
      ? {
          minutes,
          within,
          tone: "ok",
          text: "Called " + fmtGap(gap) + " after form fill",
          detail: "within 5-min window",
        }
      : {
          minutes,
          within,
          tone: gap <= HOUR ? "late" : "very_late",
          text: "Called " + fmtGap(gap) + " after form fill",
          detail: "outside 5-min window",
        };
  } else if (now.getTime() - fill.getTime() > 5 * MIN) {
    firstCall = {
      minutes: null,
      within: false,
      tone: "very_late",
      text:
        "Form filled " +
        fmtGap(now.getTime() - fill.getTime()) +
        " ago, no call logged",
      detail: "outside 5-min window",
    };
  }

  return {
    rows,
    firstCall,
    extraCalls: Math.max(0, calls.length - 6),
    emailNext: nextIdx < 0,
  };
};
