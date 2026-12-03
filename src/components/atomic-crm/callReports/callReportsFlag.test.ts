import { describe, expect, it } from "vitest";
import {
  flagOn,
  fmtDuration,
  nyDateToUtc,
  rangeFor,
  validateOutcome,
} from "./callReportsFlag";

describe("call reports flag", () => {
  it("is OFF unless the settings row says enabled", () => {
    expect(flagOn(null)).toBe(false);
    expect(flagOn(undefined)).toBe(false);
    expect(
      flagOn({
        enabled: false,
        outcomes_required_since: null,
        min_talk_seconds: 10,
      }),
    ).toBe(false);
    expect(
      flagOn({
        enabled: true,
        outcomes_required_since: null,
        min_talk_seconds: 10,
      }),
    ).toBe(true);
  });
});

describe("outcome validation", () => {
  it("requires an outcome", () => {
    expect(validateOutcome(null, "")).toMatch(/Pick/);
  });
  it("Booked needs a meeting time", () => {
    expect(validateOutcome("booked", "")).toMatch(/meeting/);
    expect(validateOutcome("booked", "2026-12-04T10:00")).toBeNull();
  });
  it("Call back time is optional", () => {
    expect(validateOutcome("call_back", "")).toBeNull();
    expect(validateOutcome("wrong_number", "")).toBeNull();
    expect(validateOutcome("not_interested", "")).toBeNull();
  });
});

describe("formatting and ranges", () => {
  it("formats durations", () => {
    expect(fmtDuration(9)).toBe("9s");
    expect(fmtDuration(65)).toBe("1m 05s");
    expect(fmtDuration(3700)).toBe("1h 1m");
  });
  it("New York midnight in winter and summer", () => {
    expect(nyDateToUtc("2026-12-03")).toBe("2026-12-03T05:00:00.000Z");
    expect(nyDateToUtc("2026-07-01")).toBe("2026-07-01T04:00:00.000Z");
  });
  it("today / 7 days / custom", () => {
    const now = new Date("2026-12-03T17:30:00Z");
    expect(rangeFor("today", now).from).toBe("2026-12-03T05:00:00.000Z");
    expect(rangeFor("7d", now).from).toBe("2026-11-27T05:00:00.000Z");
    expect(
      rangeFor("custom", now, { from: "2026-12-01", to: "2026-12-02" }),
    ).toEqual({
      from: "2026-12-01T05:00:00.000Z",
      to: "2026-12-03T05:00:00.000Z",
    });
  });
});
