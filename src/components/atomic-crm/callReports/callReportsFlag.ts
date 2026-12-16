import { tx } from "@/components/atomic-crm/i18n/tx";
/**
 * Call reports (3 Dec 2026): feature flag. Everything in this folder is hidden unless
 * call_report_settings.enabled is true in the database (default false), so the deployed
 * site shows nothing new until Gavriel's go-live yes.
 *
 * VITE_CALL_REPORTS_PREVIEW=true forces it on in a LOCAL build only (screenshots); the
 * GitHub Pages build never sets it.
 */
export const PREVIEW_FORCED =
  import.meta.env.VITE_CALL_REPORTS_PREVIEW === "true";

export type CallReportSettings = {
  enabled: boolean;
  outcomes_required_since: string | null;
  min_talk_seconds: number;
};

export const flagOn = (s: CallReportSettings | null | undefined) =>
  PREVIEW_FORCED || s?.enabled === true;

export const OUTCOMES = [
  { value: "booked", label: tx("Booked") },
  { value: "not_interested", label: tx("Not interested") },
  { value: "call_back", label: tx("Call back") },
  { value: "wrong_number", label: tx("Wrong number") },
] as const;
export type OutcomeValue = (typeof OUTCOMES)[number]["value"];

/** Validates the outcome form before it is sent. Returns an error message or null. */
export const validateOutcome = (
  outcome: OutcomeValue | null,
  meetingAt: string,
): string | null => {
  if (!outcome) return tx("Pick an outcome");
  if (outcome === "booked" && !meetingAt)
    return tx("Booked needs the meeting date and time");
  if (outcome === "booked" && isNaN(new Date(meetingAt).getTime()))
    return tx("The meeting time is not a valid date");
  return null;
};

export const fmtDuration = (s: number | null | undefined) => {
  const n = Math.max(0, Math.round(s ?? 0));
  if (n < 60) return `${n}s`;
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const sec = n % 60;
  return h ? `${h}h ${m}m` : `${m}m ${sec.toString().padStart(2, "0")}s`;
};

export type RangeKey = "today" | "7d" | "30d" | "custom";

/** [from, to) in ISO for a preset, using the America/New_York day boundary. */
export const rangeFor = (
  key: RangeKey,
  now = new Date(),
  custom?: { from: string; to: string },
): { from: string; to: string } => {
  const nyMidnight = (d: Date) => {
    const ymd = d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    return nyDateToUtc(ymd);
  };
  if (key === "custom" && custom?.from && custom?.to) {
    const to = new Date(nyDateToUtc(custom.to));
    to.setUTCDate(to.getUTCDate() + 1);
    return { from: nyDateToUtc(custom.from), to: to.toISOString() };
  }
  const days = key === "7d" ? 6 : key === "30d" ? 29 : 0;
  const start = new Date(nyMidnight(now));
  start.setUTCDate(start.getUTCDate() - days);
  return { from: start.toISOString(), to: now.toISOString() };
};

/** "2026-12-03" (a New York calendar day) -> the UTC instant of its midnight. */
export const nyDateToUtc = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  // Try both possible offsets (EST/EDT) and keep the one that lands on NY midnight.
  for (const off of [5, 4]) {
    const t = new Date(Date.UTC(y, m - 1, d, off));
    const hh = t.toLocaleString("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      hour12: false,
    });
    if (hh === "00" || hh === "24") return t.toISOString();
  }
  return new Date(Date.UTC(y, m - 1, d, 5)).toISOString();
};
