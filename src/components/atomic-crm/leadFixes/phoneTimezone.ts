/**
 * Lead local time from the phone number (no API, $0).
 * Uses Google libphonenumber's prefix -> time zone map (generated into phoneTimezoneData.ts),
 * longest-prefix match on the E.164 digits. US/Canada numbers resolve per area code.
 */
import { formatPhoneToE164 } from "../misc/formatPhoneToE164";
import { TZ_NAMES, TZ_PREFIXES } from "./phoneTimezoneData";

import { dateLocale } from "@/components/atomic-crm/i18n/tx";
/** Calls are allowed from 8:00 AM up to 8:00 PM in the lead's time. */
export const CALL_HOURS = { start: 8, end: 20 } as const;

let prefixMap: Map<string, string> | null = null;
const getMap = () => {
  if (!prefixMap) {
    prefixMap = new Map();
    for (const pair of TZ_PREFIXES.split(",")) {
      const [prefix, idx] = pair.split(":");
      prefixMap.set(prefix, TZ_NAMES[Number(idx)]);
    }
  }
  return prefixMap;
};

export const timezoneForPhone = (raw?: string | null): string | null => {
  const formatted = formatPhoneToE164(
    (raw ?? "").replace(/^\s*p:/i, "").trim(),
  );
  if (!formatted) return null;
  const digits = formatted.e164.slice(1);
  const map = getMap();
  for (let len = Math.min(digits.length, 10); len >= 1; len--) {
    const tz = map.get(digits.slice(0, len));
    if (tz && tz !== "Etc/Unknown") return tz;
  }
  return null;
};

export type LeadLocalTimeInfo = {
  timeZone: string | null;
  /** e.g. "9:14 AM" */
  timeLabel: string | null;
  /** e.g. "CST" */
  zoneLabel: string | null;
  /** City part of the zone, e.g. "Chicago" */
  place: string | null;
  hour: number | null;
  /** true / false when known, null when the zone is unknown */
  withinCallHours: boolean | null;
};

export const getLeadLocalTime = (
  raw?: string | null,
  now: Date = new Date(),
): LeadLocalTimeInfo => {
  const timeZone = timezoneForPhone(raw);
  if (!timeZone) {
    return {
      timeZone: null,
      timeLabel: null,
      zoneLabel: null,
      place: null,
      hour: null,
      withinCallHours: null,
    };
  }
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      hourCycle: "h23",
    }).format(now),
  );
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).formatToParts(now);
  // Hebrew: he-IL time (e.g. 16:54); the zone label stays the English one (e.g. CST).
  const timeParts =
    dateLocale() === "en-US"
      ? parts
      : new Intl.DateTimeFormat(dateLocale(), {
          timeZone,
          hour: "numeric",
          minute: "2-digit",
        }).formatToParts(now);
  const timeLabel = timeParts
    .filter((p) => p.type !== "timeZoneName")
    .map((p) => p.value)
    .join("")
    .replace(/[\u202f\u00a0]/g, " ")
    .trim();
  const zoneLabel = parts.find((p) => p.type === "timeZoneName")?.value ?? null;
  const place = timeZone.split("/").pop()?.replace(/_/g, " ") ?? null;
  return {
    timeZone,
    timeLabel,
    zoneLabel,
    place,
    hour,
    withinCallHours: hour >= CALL_HOURS.start && hour < CALL_HOURS.end,
  };
};
