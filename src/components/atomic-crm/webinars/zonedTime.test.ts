import { describe, expect, it } from "vitest";
import { utcIsoToZonedInputs, zonedLocalToUtcIso } from "./zonedTime";

describe("zonedLocalToUtcIso", () => {
  it("stores Eastern standard time as UTC", () => {
    expect(zonedLocalToUtcIso("2026-01-15", "19:00", "America/New_York")).toBe(
      "2026-01-16T00:00:00.000Z",
    );
  });

  it("stores Eastern daylight time as UTC", () => {
    expect(zonedLocalToUtcIso("2026-07-15", "19:00", "America/New_York")).toBe(
      "2026-07-15T23:00:00.000Z",
    );
  });

  it("handles Israel winter and summer offsets", () => {
    expect(zonedLocalToUtcIso("2026-01-15", "20:00", "Asia/Jerusalem")).toBe(
      "2026-01-15T18:00:00.000Z",
    );
    expect(zonedLocalToUtcIso("2026-07-15", "20:00", "Asia/Jerusalem")).toBe(
      "2026-07-15T17:00:00.000Z",
    );
  });

  it("rejects a local time skipped by spring-forward", () => {
    expect(() =>
      zonedLocalToUtcIso("2026-03-08", "02:30", "America/New_York"),
    ).toThrow(/does not exist/);
  });

  it("round-trips a stored instant back to the same wall clock", () => {
    const iso = zonedLocalToUtcIso("2026-11-01", "01:30", "America/New_York");
    expect(utcIsoToZonedInputs(iso, "America/New_York")).toEqual({
      date: "2026-11-01",
      time: "01:30",
    });
  });
});
