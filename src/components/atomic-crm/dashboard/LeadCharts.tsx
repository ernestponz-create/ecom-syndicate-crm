import { addDays, format, startOfDay } from "date-fns";
import { useGetList, useGetIdentity } from "ra-core";
import { Link } from "react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import type { Contact } from "../types";
import { useConfigurationContext } from "../root/ConfigurationContext";

const DAYS = 14;

/** Display-only: new leads per day (last 14 days) from first_seen, read with the same
 *  contacts query the metric cards use. No new tables, views or functions. */
export const NewLeadsChart = () => {
  const start = startOfDay(addDays(new Date(), -(DAYS - 1)));
  const { data, isPending } = useGetList<Contact>("contacts", {
    pagination: { page: 1, perPage: 1000 },
    sort: { field: "first_seen", order: "DESC" },
    filter: { "first_seen@gte": start.toISOString() },
  });

  const days = Array.from({ length: DAYS }, (_, i) => {
    const day = addDays(start, i);
    return { day, key: format(day, "yyyy-MM-dd"), count: 0 };
  });
  const byKey = new Map(days.map((d) => [d.key, d]));
  for (const c of data ?? []) {
    if (!c.first_seen) continue;
    const bucket = byKey.get(format(new Date(c.first_seen), "yyyy-MM-dd"));
    if (bucket) bucket.count += 1;
  }
  const max = Math.max(1, ...days.map((d) => d.count));

  return (
    <Card className="gap-3 py-5 shadow-xs" data-testid="new-leads-chart">
      <CardHeader className="px-5">
        <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          New leads per day
        </CardTitle>
      </CardHeader>
      <CardContent className="px-5">
        {isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : (
          <div className="flex h-44 items-end gap-2">
            {days.map((d, i) => (
              <div
                key={d.key}
                className="flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                title={`${format(d.day, "EEE MMM d")}: ${d.count}`}
              >
                <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
                  {d.count}
                </span>
                <div
                  className={
                    i === DAYS - 1
                      ? "w-full rounded-t-md bg-primary"
                      : "w-full rounded-t-md bg-[#cfe3dc]"
                  }
                  style={{ height: `${Math.max(3, (d.count / max) * 100)}%` }}
                />
                <span className="text-[10.5px] text-muted-foreground">
                  {i % 2 === 0 ? format(d.day, "d") : "\u00a0"}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

const BAR: Record<string, string> = {
  hot: "#e8590c",
  warm: "#d99a00",
  cold: "#3b82d6",
  dnc: "#6b7280",
  "in-contract": "#2f9e5a",
};

const StatusCount = ({
  value,
  label,
  all,
}: {
  value: string;
  label: string;
  all: number;
}) => {
  const { total, isPending } = useGetList<Contact>("contacts", {
    pagination: { page: 1, perPage: 1 },
    sort: { field: "id", order: "ASC" },
    filter: { status: value },
  });
  const n = total ?? 0;
  return (
    <Link
      to={`/contacts?filter=${encodeURIComponent(JSON.stringify({ status: value }))}`}
      className="my-3.5 flex items-center gap-3 no-underline text-foreground"
    >
      <span className="w-24 text-sm font-medium">{label}</span>
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-[#f0ede6]">
        <span
          className="block h-full rounded-full"
          style={{
            width: `${all > 0 ? Math.max(n > 0 ? 2 : 0, (n / all) * 100) : 0}%`,
            backgroundColor: BAR[value] ?? "#9ca3af",
          }}
        />
      </span>
      <span className="w-10 text-right text-sm font-semibold tabular-nums">
        {isPending ? "–" : n}
      </span>
    </Link>
  );
};

/** Display-only: lead count per status. One count query per status (1 row each). */
export const PipelineByStatus = () => {
  const { noteStatuses } = useConfigurationContext();
  const statuses = noteStatuses ?? [];
  const { total: all = 0 } = useGetList<Contact>("contacts", {
    pagination: { page: 1, perPage: 1 },
    sort: { field: "id", order: "ASC" },
  });
  return (
    <Card className="gap-3 py-5 shadow-xs" data-testid="pipeline-by-status">
      <CardHeader className="px-5">
        <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Leads by temperature
        </CardTitle>
      </CardHeader>
      <CardContent className="px-5">
        {statuses.map((s: any) => (
          <StatusCount
            key={s.value}
            value={s.value}
            label={s.label}
            all={all}
          />
        ))}
      </CardContent>
    </Card>
  );
};

export const DashboardGreeting = () => {
  const { identity } = useGetIdentity();
  const hour = new Date().getHours();
  const hello =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = identity?.fullName?.split(" ")[0];
  return (
    <div className="mb-5">
      <h2 className="text-[28px] font-semibold leading-tight tracking-tight">
        {first ? `${hello}, ${first}` : hello}
      </h2>
      <div className="mt-1 text-sm text-muted-foreground">
        {format(new Date(), "EEEE, MMMM d")}
      </div>
    </div>
  );
};
