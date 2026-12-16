import { dateLocale } from "@/components/atomic-crm/i18n/tx";
export type Meeting = {
  id: number;
  contact_id: number;
  event_name: string | null;
  start_time: string;
  end_time: string | null;
  invitee_timezone: string | null;
  meeting_url: string | null;
  status: "active" | "canceled" | "rescheduled";
  canceled_reason: string | null;
  contact_name: string | null;
  sales_id: number | null;
  sales_name: string | null;
};

export const CRM_TIME_ZONE = "Asia/Jerusalem";

export type MeetingGroups = {
  upcoming: Meeting[];
  past: Meeting[];
  canceled: Meeting[];
};

const endMs = (m: Meeting) =>
  Date.parse(m.end_time ?? "") || Date.parse(m.start_time) + 30 * 60 * 1000;

/** Rescheduled-away slots are hidden (the new booking replaces them). */
export function groupMeetings(meetings: Meeting[], now: number): MeetingGroups {
  const live = meetings.filter((m) => m.status !== "rescheduled");
  const active = live.filter((m) => m.status === "active");
  return {
    // Soonest first. A meeting still in progress counts as upcoming.
    upcoming: active
      .filter((m) => endMs(m) >= now)
      .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time)),
    // Most recent first.
    past: active
      .filter((m) => endMs(m) < now)
      .sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time)),
    canceled: live
      .filter((m) => m.status === "canceled")
      .sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time)),
  };
}

export function isInProgress(m: Meeting, now: number) {
  return (
    m.status === "active" && Date.parse(m.start_time) <= now && endMs(m) >= now
  );
}

export function formatMeetingTime(
  iso: string,
  timeZone: string,
): { text: string; zone: string } | null {
  try {
    const d = new Date(iso);
    const text = new Intl.DateTimeFormat(dateLocale(), {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
    const zone =
      new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
        .formatToParts(d)
        .find((p) => p.type === "timeZoneName")?.value ?? timeZone;
    return { text, zone };
  } catch {
    return null;
  }
}

/** Only allow http(s) links to be rendered as clickable. */
export function safeMeetingUrl(url: string | null | undefined) {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
