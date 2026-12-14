import { describe, expect, it } from "vitest";
import { buildTimeline } from "./callTimeline";

// Form filled Wed Dec 9 2026, 9:02 AM ET = 14:02 UTC.
const FILL = "2026-12-09T14:02:00Z";
const call = (id: number, iso: string, result: string) => ({
  id,
  called_at: iso,
  result,
});

describe("buildTimeline", () => {
  it("mockup example: 2 voicemails, 1 no answer, next due Attempt 4 on Wed Dec 16", () => {
    const t = buildTimeline(
      FILL,
      [
        call(1, "2026-12-09T14:05:00Z", "voicemail"),
        call(2, "2026-12-09T18:40:00Z", "voicemail"),
        call(3, "2026-12-10T15:00:00Z", "no_answer"),
      ],
      new Date("2026-12-10T16:00:00Z"),
    );
    expect(t.rows.map((r) => r.status ?? "pending")).toEqual([
      "voicemail",
      "voicemail",
      "no_answer",
      "pending",
      "pending",
      "pending",
    ]);
    expect(t.rows[0].dayLabel).toBe("Day 0");
    expect(t.rows[2].dayLabel).toBe("Day 1");
    expect(t.firstCall).toMatchObject({
      within: true,
      tone: "ok",
      text: "Called 3 min after form fill",
    });
    expect(t.rows[3]).toMatchObject({
      isNext: true,
      nextDueText: "Next due: Wed, Dec 16",
      dateLabel: "Wed, Dec 16",
      dayLabel: "Day 7",
    });
    expect(t.rows[4]).toMatchObject({
      dayLabel: "Day 9–10",
      dateLabel: "Dec 18–19",
    });
    expect(t.rows[5]).toMatchObject({
      dayLabel: "Day 13–14",
      dateLabel: "Dec 22–23",
    });
    expect(t.emailNext).toBe(false);
  });

  it("no calls: all upcoming, attempt 1 is next and overdue after 5 min", () => {
    const t = buildTimeline(FILL, [], new Date("2026-12-09T15:00:00Z"));
    expect(t.rows.every((r) => r.state === "pending")).toBe(true);
    expect(t.rows[0]).toMatchObject({ isNext: true, overdue: true });
    expect(t.firstCall?.tone).toBe("very_late");
  });

  it("no calls yet and still inside the 5 minutes: not overdue, no warning", () => {
    const t = buildTimeline(FILL, [], new Date("2026-12-09T14:03:00Z"));
    expect(t.rows[0]).toMatchObject({
      isNext: true,
      overdue: false,
      nextDueText: "Next due: by 9:07 AM ET",
    });
    expect(t.firstCall).toBeNull();
  });

  it("first call 8 h late is outside the window", () => {
    const t = buildTimeline(
      FILL,
      [call(1, "2026-12-09T22:02:00Z", "no_answer")],
      new Date("2026-12-09T23:00:00Z"),
    );
    expect(t.firstCall).toMatchObject({
      within: false,
      tone: "very_late",
      text: "Called 8 h after form fill",
      detail: "outside 5-min window",
    });
    expect(t.rows[1]).toMatchObject({ isNext: true, overdue: false });
    expect(t.rows[1].nextDueText).toBe(
      "Next due: Wed, Dec 9, after 9:02 PM ET",
    );
  });

  it("first call 20 min late is amber", () => {
    const t = buildTimeline(
      FILL,
      [call(1, "2026-12-09T14:22:00Z", "reached")],
      new Date("2026-12-09T15:00:00Z"),
    );
    expect(t.firstCall).toMatchObject({ tone: "late", within: false });
  });

  it("six calls done: email step is next; extra calls are counted", () => {
    const calls = Array.from({ length: 7 }, (_, i) =>
      call(
        i,
        "2026-12-" + String(9 + i).padStart(2, "0") + "T15:00:00Z",
        "no_answer",
      ),
    );
    const t = buildTimeline(FILL, calls, new Date("2026-12-20T15:00:00Z"));
    expect(t.emailNext).toBe(true);
    expect(t.extraCalls).toBe(1);
    expect(t.rows.some((r) => r.isNext)).toBe(false);
  });

  it("late-started lead: next attempt is never dated before the last call", () => {
    // Form Nov 30; calls Dec 7, Dec 8, Dec 8; today Dec 9 -> attempt 4 is due today, not Dec 7.
    const t = buildTimeline(
      "2026-11-30T21:17:00Z",
      [
        call(1, "2026-12-07T19:34:00Z", "voicemail"),
        call(2, "2026-12-08T15:10:00Z", "voicemail"),
        call(3, "2026-12-08T20:02:00Z", "no_answer"),
      ],
      new Date("2026-12-09T15:00:00Z"),
    );
    expect(t.rows[3]).toMatchObject({
      isNext: true,
      overdue: false,
      dateLabel: "Wed, Dec 9",
      nextDueText: "Next due: Wed, Dec 9",
    });
    expect(t.rows[4].dateLabel).toBe("Thu, Dec 10");
    expect(t.rows[5].dateLabel).toBe("Dec 13–14");
  });

  it("no call logged and past 5 min: next due is call now", () => {
    const t = buildTimeline(FILL, [], new Date("2026-12-09T20:00:00Z"));
    expect(t.rows[0].nextDueText).toBe("Next due: call now");
  });

  it("a missed planned day is shown as overdue", () => {
    const t = buildTimeline(
      FILL,
      [
        call(1, "2026-12-09T14:05:00Z", "voicemail"),
        call(2, "2026-12-09T19:00:00Z", "voicemail"),
        call(3, "2026-12-10T15:00:00Z", "no_answer"),
      ],
      new Date("2026-12-18T15:00:00Z"),
    );
    expect(t.rows[3]).toMatchObject({
      isNext: true,
      overdue: true,
      nextDueText: "Overdue: was due Wed, Dec 16",
    });
  });

  it("days roll over at New York midnight", () => {
    // 11:30 PM ET Dec 9 = 04:30 UTC Dec 10 -> still Day 0.
    const t = buildTimeline(
      FILL,
      [call(1, "2026-12-10T04:30:00Z", "voicemail")],
      new Date("2026-12-10T05:00:00Z"),
    );
    expect(t.rows[0].dayLabel).toBe("Day 0");
    expect(t.rows[0].dateLabel).toBe("Wed, Dec 9");
  });
});

describe("on-time bubbles", () => {
  const t = (iso: string[]) => iso;
  void t;
  it("on-time cadence: all green", () => {
    const tl = buildTimeline(
      FILL,
      [
        call(1, "2026-12-09T14:05:00Z", "voicemail"), // 3 min
        call(2, "2026-12-09T18:40:00Z", "voicemail"), // same day, 4h35 later
        call(3, "2026-12-10T15:00:00Z", "no_answer"), // Day 1
        call(4, "2026-12-16T15:00:00Z", "no_answer"), // Day 7
        call(5, "2026-12-19T15:00:00Z", "no_answer"), // Day 10
        call(6, "2026-12-22T15:00:00Z", "no_answer"), // Day 13
      ],
      new Date("2026-12-23T15:00:00Z"),
    );
    expect(tl.rows.map((r) => r.timing?.label)).toEqual(
      Array(6).fill("On time"),
    );
  });

  it("late first call is red with the gap; attempt 2 less than 4 h later is Too soon", () => {
    const tl = buildTimeline(
      FILL,
      [
        call(1, "2026-12-09T22:02:00Z", "no_answer"), // 8 h
        call(2, "2026-12-09T23:00:00Z", "no_answer"), // 58 min later
      ],
      new Date("2026-12-10T15:00:00Z"),
    );
    expect(tl.rows[0].timing).toEqual({
      tone: "late",
      label: "Late",
      detail: "Called 8 h after form fill",
    });
    expect(tl.rows[1].timing).toMatchObject({
      tone: "late",
      label: "Too soon",
    });
  });

  it("late-started old lead (lead 60 pattern): bubbles on every logged attempt", () => {
    const tl = buildTimeline(
      "2026-11-27T03:06:30Z", // Nov 26, 10:06 PM ET
      [
        call(1, "2026-12-03T14:04:00Z", "voicemail"),
        call(2, "2026-12-03T17:50:00Z", "voicemail"),
        call(3, "2026-12-03T17:51:00Z", "voicemail"),
        call(4, "2026-12-07T13:07:00Z", "voicemail"),
        call(5, "2026-12-08T15:17:00Z", "voicemail"),
        call(6, "2026-12-08T18:26:00Z", "voicemail"),
      ],
      new Date("2026-12-14T20:00:00Z"),
    );
    expect(tl.emailNext).toBe(true);
    expect(tl.rows.every((r) => r.timing)).toBe(true);
  });

  it("pending attempts: no bubble before the window ends, Missed / overdue after", () => {
    const calls = [
      call(1, "2026-12-09T14:05:00Z", "voicemail"),
      call(2, "2026-12-09T19:00:00Z", "voicemail"),
      call(3, "2026-12-10T15:00:00Z", "no_answer"),
    ];
    const onDueDay = buildTimeline(
      FILL,
      calls,
      new Date("2026-12-16T20:00:00Z"),
    );
    expect(onDueDay.rows[3].timing).toBeUndefined();
    expect(onDueDay.rows[4].timing).toBeUndefined();
    const after = buildTimeline(FILL, calls, new Date("2026-12-18T15:00:00Z"));
    expect(after.rows[3].timing).toMatchObject({
      tone: "late",
      label: "Missed / overdue",
      detail: "Due Dec 16, no call logged",
    });
  });

  it("no calls: attempt 1 missed after 5 min, nothing within 5 min", () => {
    expect(
      buildTimeline(FILL, [], new Date("2026-12-09T14:03:00Z")).rows[0].timing,
    ).toBeUndefined();
    expect(
      buildTimeline(FILL, [], new Date("2026-12-09T15:00:00Z")).rows[0].timing,
    ).toMatchObject({ label: "Missed / overdue" });
  });
});

describe("booked leads", () => {
  it("booked lead: pending attempts are not needed, no missed bubbles, no next due", () => {
    const tl = buildTimeline(
      FILL,
      [call(1, "2026-12-09T14:05:00Z", "voicemail")],
      new Date("2026-12-20T15:00:00Z"),
      { booked: true, meetingAt: "2026-12-15T17:30:00Z" },
    );
    expect(tl.rows[0].timing?.label).toBe("On time");
    for (const r of tl.rows.slice(1)) {
      expect(r.notNeeded).toBe(true);
      expect(r.timing).toBeUndefined();
      expect(r.isNext).toBe(false);
      expect(r.nextDueText).toBeUndefined();
    }
    expect(tl.booked).toBe(true);
    expect(tl.meetingAt).toBe("2026-12-15T17:30:00Z");
    expect(tl.emailNext).toBe(false);
  });

  it("not booked: unchanged", () => {
    const tl = buildTimeline(FILL, [], new Date("2026-12-20T15:00:00Z"), {
      booked: false,
    });
    expect(tl.rows[0].timing?.label).toBe("Missed / overdue");
    expect(tl.booked).toBe(false);
  });
});
