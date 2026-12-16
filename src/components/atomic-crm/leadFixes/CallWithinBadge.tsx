import { useEffect, useState } from "react";
import { CALL_HOURS } from "./phoneTimezone";

import { tx } from "@/components/atomic-crm/i18n/tx";

type Props = {
  deadline?: string | null;
  timezone?: string | null;
  className?: string;
};

const tzOrEt = (tz?: string | null) => tz || "America/New_York";

const hourInTz = (d: Date, tz: string) =>
  Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hourCycle: "h23",
    }).format(d),
  );

const minuteInTz = (d: Date, tz: string) =>
  Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      minute: "2-digit",
    }).format(d),
  );

const fmtMins = (ms: number) => {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return tx("%{0} min", { "0": mins });
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? tx("%{0} h %{1} min", { "0": h, "1": m }) : `${h} h`;
};

/**
 * "Call within 42 min" during the lead's 8 AM–8 PM; when the clock is paused
 * overnight, "Call within 30 min from 8:00 AM" (the deadline is always inside
 * calling hours, so remaining calling time is deadline-of-day minus 8 AM).
 */
export const CallWithinBadge = ({ deadline, timezone, className }: Props) => {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 15_000);
    return () => clearInterval(id);
  }, []);
  if (!deadline) return null;
  const tz = tzOrEt(timezone);
  const now = new Date();
  const dl = new Date(deadline);
  if (Number.isNaN(dl.getTime())) return null;
  const hour = hourInTz(now, tz);
  const inHours = hour >= CALL_HOURS.start && hour < CALL_HOURS.end;
  if (dl.getTime() <= now.getTime()) {
    return (
      <span
        className={`inline-flex items-center rounded-md bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-900/40 dark:text-red-200 ${className ?? ""}`}
        data-testid="call-within"
        data-state="due"
      >
        {tx("Call now — the 60-minute window is up")}
      </span>
    );
  }
  const left = inHours
    ? dl.getTime() - now.getTime()
    : Math.max(
        60_000,
        ((hourInTz(dl, tz) - CALL_HOURS.start) * 60 + minuteInTz(dl, tz)) *
          60_000,
      );
  const label = inHours
    ? `Call within ${fmtMins(left)}`
    : `Call within ${fmtMins(left)} from 8:00 AM`;
  return (
    <span
      className={`inline-flex items-center rounded-md bg-orange-100 px-1.5 py-0.5 text-xs font-semibold text-orange-900 dark:bg-orange-900/40 dark:text-orange-200 ${className ?? ""}`}
      data-testid="call-within"
      data-state={inHours ? "live" : "paused"}
    >
      {label}
    </span>
  );
};
