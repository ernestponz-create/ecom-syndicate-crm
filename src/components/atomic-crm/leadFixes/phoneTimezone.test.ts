import { describe, expect, it } from "vitest";
import { getLeadLocalTime, timezoneForPhone } from "./phoneTimezone";

describe("timezoneForPhone", () => {
  it("maps US area codes", () => {
    expect(timezoneForPhone("+1 212 555 1234")).toBe("America/New_York");
    expect(timezoneForPhone("p:+19564556659")).toBe("America/Chicago");
    expect(timezoneForPhone("5127452741")).toBe("America/Chicago");
    expect(timezoneForPhone("+12088663061")).toMatch(
      /America\/(Boise|Denver|Los_Angeles)/,
    );
    expect(timezoneForPhone("p:9169032105")).toBe("America/Los_Angeles");
  });
  it("maps other countries", () => {
    expect(timezoneForPhone("+972 54 123 4567")).toBe("Asia/Jerusalem");
    expect(timezoneForPhone("+44 20 7946 0000")).toBe("Europe/London");
  });
  it("returns null for junk", () => {
    expect(timezoneForPhone("123")).toBeNull();
    expect(timezoneForPhone("")).toBeNull();
  });
});

describe("getLeadLocalTime", () => {
  it("flags calls before 8 AM in the lead's time", () => {
    // 12:30 UTC = 7:30 AM EST
    const early = getLeadLocalTime(
      "+12125551234",
      new Date("2026-12-02T12:30:00Z"),
    );
    expect(early.withinCallHours).toBe(false);
    expect(early.timeLabel).toBe("7:30 AM");
    // 13:30 UTC = 8:30 AM EST but 6:30 AM PST
    expect(
      getLeadLocalTime("+12125551234", new Date("2026-12-02T13:30:00Z"))
        .withinCallHours,
    ).toBe(true);
    expect(
      getLeadLocalTime("+19169032105", new Date("2026-12-02T13:30:00Z"))
        .withinCallHours,
    ).toBe(false);
    // 01:30 UTC = 8:30 PM EST (too late)
    expect(
      getLeadLocalTime("+12125551234", new Date("2026-12-03T01:30:00Z"))
        .withinCallHours,
    ).toBe(false);
  });
  it("is unknown without a zone", () => {
    expect(getLeadLocalTime("abc").withinCallHours).toBeNull();
  });
});
