import { tx, dateLocale } from "@/components/atomic-crm/i18n/tx";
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
  /** Next steps confirmed: the agreed next-step time, when saved. */
  next_step_at?: string | null;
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
  /**
   * On-time bubble under the attempt: green "On time", red "Late" / "Too soon" / "Early" for a logged
   * call, red "Missed / overdue" for a pending attempt whose window has passed. Undefined = no bubble.
   */
  timing?: TimingBubble;
  /** Booked lead: this attempt was not made and is no longer needed (greyed out, no bubble). */
  notNeeded?: boolean;
};

export type TimingBubble = {
  tone: "on_time" | "late";
  /** "On time", "Late", "Too soon", "Early", "Missed / overdue" */
  label: string;
  /** Short reason, e.g. "Called 7 days 22 h after form fill", "Due Dec 8, called Dec 9". */
  detail?: string;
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
  /** True when the lead booked a meeting: the cadence stops and the last step is "Call booked". */
  booked: boolean;
  /** Booked meeting start (ISO), when known. */
  meetingAt: string | null;
  /** True when a "Next steps confirmed" call was logged: the cadence stops at that attempt (Gavriel, 2026-12-16). */
  stoppedNextSteps: boolean;
  /** The agreed next-step time of the stopping call (ISO), when saved. */
  nextStepAt: string | null;
};

export type BookedOption = {
  booked: boolean;
  meetingAt?: string | null;
} | null;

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
  new Date(dayNum * 86_400_000 + 12 * HOUR).toLocaleDateString(dateLocale(), {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const dayNumberShort = (dayNum: number) =>
  new Date(dayNum * 86_400_000 + 12 * HOUR).toLocaleDateString(dateLocale(), {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });

export const fmtEtTime = (d: Date) =>
  new Intl.DateTimeFormat(dateLocale(), {
    timeZone: TIMELINE_TZ,
    hour: "numeric",
    minute: "2-digit",
  }).format(d) + " ET";

/** "Dec 18–19" (English) or "18–19 בדצמ׳" (Hebrew). */
const dayRangeShort = (lo: number, hi: number) =>
  dateLocale() === "en-US"
    ? dayNumberShort(lo) + "–" + dayNumberShort(hi).replace(/^[A-Za-z]+ /, "")
    : new Date(lo * 86_400_000 + 12 * HOUR).getUTCDate() +
      "–" +
      dayNumberShort(hi);

/** "3 min", "1 h 20 min", "2 days 3 h" */
export const fmtGap = (ms: number): string => {
  const mins = Math.max(0, Math.round(ms / MIN));
  if (mins < 60) return tx("%{0} min", { 0: mins });
  const h = Math.floor(mins / 60);
  if (h < 24)
    return mins % 60
      ? tx("%{0} h %{1} min", { 0: h, 1: mins % 60 })
      : tx("%{0} h", { 0: h });
  const d = Math.floor(h / 24);
  return h % 24
    ? tx(d === 1 ? "%{0} day %{1} h" : "%{0} days %{1} h", { 0: d, 1: h % 24 })
    : tx(d === 1 ? "%{0} day" : "%{0} days", { 0: d });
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
  bookedIn: BookedOption = null,
  /** Purchased-list lead: day 0 is when the lead was posted into the CRM (first_seen), not a form fill. */
  posted = false,
): Timeline => {
  const fill = new Date(formFilledAt);
  const startWord = posted ? "the lead was posted" : "form fill";
  const day0 = etDayNumber(fill);
  const today = etDayNumber(now);
  const allCalls = [...callsIn].sort(
    (a, b) => new Date(a.called_at).getTime() - new Date(b.called_at).getTime(),
  );
  // "Next steps confirmed" stops the cadence at that call: later calls are not cadence attempts.
  const stopIdx = allCalls.findIndex(
    (c) => c.result === "next_steps_confirmed",
  );
  const stoppedNextSteps = stopIdx >= 0;
  const calls = stoppedNextSteps ? allCalls.slice(0, stopIdx + 1) : allCalls;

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
        dayLabel: "Day " + Math.max(0, dayNum - day0), // English on purpose: parsed by dueCalls/nextTouch; translated on screen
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
      hint = posted
        ? tx("within 5 min of the lead being posted")
        : tx("within 5 min of form fill");
      dueAt = fill.getTime() + 5 * MIN;
    } else if (n === 2) {
      hint = tx("4+ hrs after attempt 1");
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
    const dateLabel = lo === hi ? dayNumberLabel(lo) : dayRangeShort(lo, hi);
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
        ? tx("Next due: call now")
        : tx("Next due: by %{0}", {
            0: fmtEtTime(new Date(r._dueAt as number)),
          });
    } else if (r.overdue) {
      r.nextDueText = tx("Overdue: was due %{0}", { 0: r.dateLabel });
    } else if (r.n === 2 && r._dueAt != null) {
      r.nextDueText = tx("Next due: %{0}, after %{1}", {
        0: r.dateLabel,
        1: fmtEtTime(new Date(r._dueAt)),
      });
    } else {
      r.nextDueText = tx("Next due: %{0}", { 0: r.dateLabel });
    }
  }
  rows.forEach((r) => delete (r as TimelineRow & { _dueAt?: number })._dueAt);

  addTiming(rows, fill, day0, now, today, startWord);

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
          text: tx("Called %{0} after %{1}", {
            0: fmtGap(gap),
            1: tx(startWord),
          }),
          detail: tx("within 5-min window"),
        }
      : {
          minutes,
          within,
          tone: gap <= HOUR ? "late" : "very_late",
          text: tx("Called %{0} after %{1}", {
            0: fmtGap(gap),
            1: tx(startWord),
          }),
          detail: tx("outside 5-min window"),
        };
  } else if (now.getTime() - fill.getTime() > 5 * MIN) {
    firstCall = {
      minutes: null,
      within: false,
      tone: "very_late",
      text: tx(
        posted
          ? "Lead posted %{0} ago, no call logged"
          : "Form filled %{0} ago, no call logged",
        { 0: fmtGap(now.getTime() - fill.getTime()) },
      ),
      detail: tx("outside 5-min window"),
    };
  }

  const booked = !!bookedIn?.booked;
  if (booked && !stoppedNextSteps) {
    // The lead booked a call: stop the cadence. Attempts not made are no longer needed, so they get
    // no "Next due" and no missed/overdue bubble. Logged attempts keep their on-time/late bubble.
    rows.forEach((r) => {
      if (r.state === "pending") {
        r.notNeeded = true;
        r.isNext = false;
        r.overdue = false;
        delete r.nextDueText;
        delete r.timing;
      }
    });
  }

  if (stoppedNextSteps) {
    rows.splice(Math.min(stopIdx + 1, rows.length));
    rows.forEach((r) => {
      r.isNext = false;
      delete r.nextDueText;
    });
  }

  return {
    rows,
    firstCall,
    extraCalls: stoppedNextSteps ? 0 : Math.max(0, calls.length - 6),
    emailNext: nextIdx < 0 && !booked && !stoppedNextSteps,
    booked,
    meetingAt: booked ? (bookedIn?.meetingAt ?? null) : null,
    stoppedNextSteps,
    nextStepAt: stoppedNextSteps
      ? (allCalls[stopIdx].next_step_at ?? null)
      : null,
  };
};

const ON_TIME: TimingBubble = { tone: "on_time", label: "On time" };
const late = (label: string, detail: string): TimingBubble => ({
  tone: "late",
  label,
  detail,
});
const dueText = (lo: number, hi: number) =>
  lo === hi ? dayNumberShort(lo) : dayRangeShort(lo, hi);

/**
 * On-time bubbles, recomputed from the logged calls on every render (nothing stored).
 *
 * Tolerance (America/New_York calendar days, the same days the "Next due" dates use):
 * - Attempt 1: on time when logged within 5 minutes of the form fill.
 * - Attempt 2: on time when logged at least 4 h after attempt 1 and no later than the day attempt 1 + 4 h
 *   falls on (normally Day 0, the same day as the form fill).
 * - Attempts 3–6: on time when logged on the scheduled day(s): Day 1, Day 7, Day 9–10, Day 13–14.
 *   If the previous attempt was itself made after that window starts, the window moves to the day after
 *   the previous attempt (exactly like the "Next due" date shown for that attempt), so a rep is not marked
 *   late for a slot that had already passed before the previous attempt.
 * - Every attempt after the first must also be at least 4 h after the previous attempt ("Too soon").
 * - A call before its window is red "Early".
 * - A pending attempt gets a red "Missed / overdue" bubble only once its window has fully passed
 *   (attempt 1: 5 min after the form fill; others: after the end of the last due day).
 */
const addTiming = (
  rows: TimelineRow[],
  fill: Date,
  day0: number,
  now: Date,
  today: number,
  startWord = "form fill",
) => {
  let prevDay = day0; // day the previous attempt sits on (call day, or planned day if missed)
  let prevAt: number | null = null; // time of the previous logged attempt
  rows.forEach((row, i) => {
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

    if (row.state === "done") {
      const at = new Date(row.calledAt as string);
      const day = etDayNumber(at);
      const gapPrev = prevAt != null ? at.getTime() - prevAt : null;
      if (n === 1) {
        const gap = at.getTime() - fill.getTime();
        row.timing =
          gap <= 5 * MIN
            ? ON_TIME
            : late(
                "Late",
                tx("Called %{0} after %{1}", {
                  0: fmtGap(gap),
                  1: tx(startWord),
                }),
              );
      } else if (gapPrev != null && gapPrev < 4 * HOUR) {
        row.timing = late(
          "Too soon",
          tx("Only %{0} after attempt %{1} (needs 4 h)", {
            0: fmtGap(gapPrev),
            1: n - 1,
          }),
        );
      } else if (day > hi) {
        row.timing = late(
          "Late",
          tx("Due %{0}, called %{1}", {
            0: dueText(lo, hi),
            1: dayNumberShort(day),
          }),
        );
      } else if (day < lo) {
        row.timing = late(
          "Early",
          tx("Due %{0}, called %{1}", {
            0: dueText(lo, hi),
            1: dayNumberShort(day),
          }),
        );
      } else {
        row.timing = ON_TIME;
      }
      prevDay = day;
      prevAt = at.getTime();
      return;
    }

    // Pending attempt.
    const passed =
      n === 1 ? now.getTime() > fill.getTime() + 5 * MIN : hi < today;
    if (passed) {
      row.timing = late(
        "Missed / overdue",
        n === 1
          ? tx("Due by %{0}, no call logged", {
              0: fmtEtTime(new Date(fill.getTime() + 5 * MIN)),
            })
          : tx("Due %{0}, no call logged", { 0: dueText(lo, hi) }),
      );
    }
    prevDay = lo;
  });
};
