import { describe, expect, it } from "vitest";
import { buildTimeline } from "./callTimeline";
import { evaluateDueCall } from "./dueCalls";
import { pickNextTouch, type NextTouchLead } from "./nextTouch";

// Tuesday Dec 15 2026, 1:00 PM New York (18:00 UTC)
const now = new Date("2026-12-15T18:00:00Z");
const purchased = (o: Partial<NextTouchLead> = {}): NextTouchLead => ({
  id: 214,
  first_name: "P",
  sales_id: 7,
  lead_source: null,
  submitted_at: null,
  first_seen: "2026-12-09T07:22:40Z",
  phone: "+12125551234",
  status: "warm",
  ...o,
});

describe("purchased-list leads in the call cadence (timed from first_seen)", () => {
  it("timeline says the lead was posted, not form fill", () => {
    const tl = buildTimeline("2026-12-09T07:22:40Z", [], now, null, true);
    expect(tl.rows[0].hint).toBe("within 5 min of the lead being posted");
    expect(tl.rows[0].dayLabel).toBe("Day 0");
    const form = buildTimeline("2026-12-09T07:22:40Z", [], now, null);
    expect(form.rows[0].hint).toBe("within 5 min of form fill");
  });

  it("is due from first_seen, and keeps the exclusions", () => {
    const e = evaluateDueCall(purchased(), [], false, now);
    expect(e.due?.attempt).toBe(1);
    expect(
      evaluateDueCall(purchased({ phone_invalid: true }), [], false, now)
        .excluded,
    ).toBe("invalid_phone");
    expect(
      evaluateDueCall(purchased({ status: "dnc" }), [], false, now).excluded,
    ).toBe("dnc");
    expect(
      evaluateDueCall(purchased({ phone: null }), [], false, now).excluded,
    ).toBe("no_phone");
    expect(evaluateDueCall(purchased(), [], true, now).excluded).toBe("booked");
  });

  it("next touch includes a purchased-list lead", () => {
    const p = pickNextTouch([purchased()], new Map(), new Set(), null, now);
    expect(p?.lead.id).toBe(214);
  });
});
