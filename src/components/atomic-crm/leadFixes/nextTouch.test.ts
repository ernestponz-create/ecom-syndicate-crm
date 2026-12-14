import { describe, expect, it } from "vitest";
import { pickNextTouch, type NextTouchLead } from "./nextTouch";

// Monday Dec 14 2026, 3:30 PM New York (20:30 UTC)
const now = new Date("2026-12-14T20:30:00Z");
const lead = (o: Partial<NextTouchLead>): NextTouchLead => ({
  id: 1,
  first_name: "A",
  sales_id: 7,
  lead_source: "meta-instant-form",
  submitted_at: "2026-12-08T15:00:00Z",
  phone: "+12125551234",
  status: "warm",
  ...o,
});
const calls = (id: number, times: string[]) =>
  [
    String(id),
    times.map((t, i) => ({ id: i, result: "no_answer", called_at: t })),
  ] as const;

describe("pickNextTouch", () => {
  it("puts a brand-new uncalled lead first", () => {
    const leads = [
      lead({ id: 1 }),
      lead({ id: 2, submitted_at: "2026-12-14T20:28:00Z" }),
    ];
    const p = pickNextTouch(
      leads,
      new Map([calls(1, ["2026-12-08T15:10:00Z"])]),
      new Set(),
      9,
      now,
    );
    expect(p?.lead.id).toBe(2);
    expect(p?.reason).toBe("New lead · call within 5 min");
  });

  it("skips DNC, booked, unassigned, 6 attempts, and leads outside call hours", () => {
    const leads = [
      lead({ id: 1, status: "dnc" }),
      lead({ id: 2, tags: [9] }),
      lead({ id: 3 }),
      lead({ id: 4, sales_id: null }),
      lead({ id: 5 }),
      lead({ id: 6, phone: "+18085551234" }), // Hawaii 10:30 AM? 20:30 UTC = 10:30 HST ok
    ];
    const p = pickNextTouch(
      leads,
      new Map([
        calls(
          5,
          ["a", "b", "c", "d", "e", "f"].map(
            (_, i) => "2026-12-0" + (i + 1) + "T15:00:00Z",
          ),
        ),
      ]),
      new Set(["3"]),
      9,
      now,
    );
    expect(p?.lead.id).toBe(6);
  });

  it("skips a lead called less than 4 hours ago or 3 times this week", () => {
    const leads = [lead({ id: 1 }), lead({ id: 2 })];
    const p = pickNextTouch(
      leads,
      new Map([
        calls(1, ["2026-12-14T18:00:00Z"]),
        calls(2, [
          "2026-12-09T15:00:00Z",
          "2026-12-10T15:00:00Z",
          "2026-12-12T15:00:00Z",
        ]),
      ]),
      new Set(),
      9,
      now,
    );
    expect(p).toBeNull();
  });

  it("treats a lead with no lead source but a saved form-fill time as a form lead", () => {
    const p = pickNextTouch(
      [lead({ id: 1, lead_source: null })],
      new Map([calls(1, ["2026-12-08T15:10:00Z"])]),
      new Set(),
      9,
      now,
    );
    expect(p?.attempt).toBe(2);
    expect(p?.reason).toBe("Attempt 2 · overdue (was due Tue, Dec 8)");
  });
});
