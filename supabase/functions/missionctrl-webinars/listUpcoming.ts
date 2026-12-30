export type PublicWebinarSession = {
  id: string;
  starts_at: string;
  timezone: string;
  duration_minutes: number;
};

export type SessionRow = {
  id: string;
  starts_at: string;
  timezone: string;
  duration_minutes: number;
  cancelled_at?: string | null;
};

const MAX_SESSIONS = 10;

export function toIsoUtc(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error("invalid starts_at");
  }
  return d.toISOString();
}

/** Public payload: upcoming, not cancelled, soonest first, at most 10. */
export function listUpcomingSessions(
  rows: SessionRow[],
  nowMs = Date.now(),
): PublicWebinarSession[] {
  return rows
    .filter(
      (row) => !row.cancelled_at && new Date(row.starts_at).getTime() > nowMs,
    )
    .sort(
      (a, b) =>
        new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
    )
    .slice(0, MAX_SESSIONS)
    .map((row) => ({
      id: String(row.id),
      starts_at: toIsoUtc(row.starts_at),
      timezone: row.timezone,
      duration_minutes: Number(row.duration_minutes),
    }));
}
