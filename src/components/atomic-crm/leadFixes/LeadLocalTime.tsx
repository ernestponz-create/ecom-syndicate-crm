import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";
import { CALL_HOURS, getLeadLocalTime } from "./phoneTimezone";

import { tx } from "@/components/atomic-crm/i18n/tx";

const useMinuteTick = () => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
};

const fmtHour = (h: number) =>
  `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;

/** The lead's current local time from their phone number, with an OK / too early / too late hint. */
export const LeadLocalTime = ({
  phone,
  compact = false,
  className,
}: {
  phone?: string | null;
  compact?: boolean;
  className?: string;
}) => {
  const now = useMinuteTick();
  if (!phone) return null;
  const info = getLeadLocalTime(phone, now);

  if (!info.timeZone) {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400",
          className,
        )}
        data-testid="lead-local-time"
        data-callable="unknown"
        title={tx("Time zone unknown from this number. Check before calling.")}
      >
        <Clock className="size-3" />
        {compact
          ? tx("Time unknown")
          : tx("Lead's local time unknown: check before calling")}
      </span>
    );
  }

  const ok = info.withinCallHours === true;
  const tooEarly = !ok && (info.hour ?? 0) < CALL_HOURS.start;
  const status = ok
    ? tx("OK to call")
    : tooEarly
      ? tx("Too early: calls from %{0}", { 0: fmtHour(CALL_HOURS.start) })
      : tx("Too late: calls until %{0}", { 0: fmtHour(CALL_HOURS.end) });

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs",
        ok
          ? "text-green-700 dark:text-green-400"
          : "text-red-600 dark:text-red-400 font-medium",
        className,
      )}
      data-testid="lead-local-time"
      data-callable={ok ? "yes" : "no"}
      title={tx("%{0}. Calls allowed %{1} to %{2} in the lead's time.", {
        "0": info.timeZone,
        "1": fmtHour(CALL_HOURS.start),
        "2": fmtHour(CALL_HOURS.end),
      })}
    >
      <Clock className="size-3" />
      {compact ? (
        <>
          {info.timeLabel} {info.zoneLabel}
          {!ok && tx(" · not now")}
        </>
      ) : (
        <>
          {info.timeLabel} {tx("their time (")}
          {info.place}, {info.zoneLabel}) · {status}
        </>
      )}
    </span>
  );
};
