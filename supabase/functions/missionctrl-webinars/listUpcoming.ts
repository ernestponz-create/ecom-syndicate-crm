export type PublicWebinarSession = {
  id: string;
  starts_at: string;
  timezone: string;
  duration_minutes: number;
  max_attendees: number;
  registration_cap: number;
  spots_remaining: number;
};

export type SessionRow = {
  id: string;
  starts_at: string;
  timezone: string;
  duration_minutes: number;
  max_attendees?: number | null;
  registration_cap_multiplier?: number | string | null;
  cancelled_at?: string | null;
};

const MAX_SESSIONS = 10;
export const DEFAULT_MAX_ATTENDEES = 40;
export const DEFAULT_REG_CAP_MULTIPLIER = 2.5;

export function registrationCap(
  maxAttendees?: number | null,
  multiplier?: number | string | null,
): number {
  const max =
    typeof maxAttendees === "number" && Number.isFinite(maxAttendees) && maxAttendees >= 1
      ? maxAttendees
      : DEFAULT_MAX_ATTENDEES;
  const multNum = Number(multiplier);
  const mult =
    Number.isFinite(multNum) && multNum >= 1 ? multNum : DEFAULT_REG_CAP_MULTIPLIER;
  return Math.max(1, Math.ceil(max * mult));
}

export function toIsoUtc(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error("invalid starts_at");
  }
  return d.toISOString();
}

/** Public payload: upcoming, not cancelled, not full, soonest first, at most 10. */
export function listUpcomingSessions(
  rows: SessionRow[],
  nowMs = Date.now(),
  regCounts: Record<string, number> = {},
): PublicWebinarSession[] {
  return rows
    .filter((row) => !row.cancelled_at && new Date(row.starts_at).getTime() > nowMs)
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
    .map((row) => {
      const id = String(row.id);
      const maxAtt =
        typeof row.max_attendees === "number" && row.max_attendees >= 1
          ? row.max_attendees
          : DEFAULT_MAX_ATTENDEES;
      const cap = registrationCap(maxAtt, row.registration_cap_multiplier);
      const used = regCounts[id] ?? 0;
      const spots = Math.max(0, cap - used);
      return {
        id,
        starts_at: toIsoUtc(row.starts_at),
        timezone: row.timezone,
        duration_minutes: Number(row.duration_minutes),
        max_attendees: maxAtt,
        registration_cap: cap,
        spots_remaining: spots,
      };
    })
    .filter((s) => s.spots_remaining > 0)
    .slice(0, MAX_SESSIONS);
}
