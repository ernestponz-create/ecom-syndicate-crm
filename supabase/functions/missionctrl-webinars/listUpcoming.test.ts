import { describe, expect, it } from "vitest";
import { listUpcomingSessions } from "./listUpcoming";

const now = Date.parse("2026-12-29T18:00:00.000Z");

describe("listUpcomingSessions", () => {
  it("returns only future non-cancelled sessions, soonest first, max 10", () => {
    const rows = [
      {
        id: "past",
        starts_at: "2026-12-01T15:00:00.000Z",
        timezone: "America/New_York",
        duration_minutes: 60,
      },
      {
        id: "cancelled",
        starts_at: "2027-01-10T15:00:00.000Z",
        timezone: "America/New_York",
        duration_minutes: 60,
        cancelled_at: "2026-12-20T00:00:00.000Z",
      },
      {
        id: "later",
        starts_at: "2027-02-01T20:00:00+00:00",
        timezone: "Asia/Jerusalem",
        duration_minutes: 45,
      },
      {
        id: "soon",
        starts_at: "2027-01-05T18:00:00.000Z",
        timezone: "America/New_York",
        duration_minutes: 90,
      },
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `extra-${i}`,
        starts_at: `2027-03-${String(i + 1).padStart(2, "0")}T12:00:00.000Z`,
        timezone: "UTC",
        duration_minutes: 30,
      })),
    ];

    const sessions = listUpcomingSessions(rows, now);
    expect(sessions).toHaveLength(10);
    expect(sessions[0]).toEqual({
      id: "soon",
      starts_at: "2027-01-05T18:00:00.000Z",
      timezone: "America/New_York",
      duration_minutes: 90,
    });
    expect(sessions[1].id).toBe("later");
    expect(sessions[1].starts_at).toBe("2027-02-01T20:00:00.000Z");
    expect(sessions.map((s) => s.id)).not.toContain("past");
    expect(sessions.map((s) => s.id)).not.toContain("cancelled");
    expect(Object.keys(sessions[0]).sort()).toEqual([
      "duration_minutes",
      "id",
      "starts_at",
      "timezone",
    ]);
  });

  it("returns an empty list when nothing is upcoming", () => {
    expect(listUpcomingSessions([], now)).toEqual([]);
  });
});
