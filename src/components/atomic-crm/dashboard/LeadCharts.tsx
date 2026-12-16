import { useEffect, useMemo, useState } from "react";
import { addDays, format, startOfDay } from "date-fns";
import { useGetList, useGetIdentity } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

import type { Contact } from "../types";
import { useConfigurationContext } from "../root/ConfigurationContext";
import { listDueCalls } from "../leadFixes/dueCalls";
import { loadDueCalls } from "../leadFixes/dueCallsData";

import { tx, isRtl } from "@/components/atomic-crm/i18n/tx";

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
          {tx("New leads per day")}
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
      <span className="w-10 text-end text-sm font-semibold tabular-nums">
        {isPending ? "–" : n}
      </span>
    </Link>
  );
};

const idsFilter = (ids: (number | string)[]) =>
  "(" + (ids.length ? ids.join(",") : "-1") + ")";

const contactsUrl = (filter: Record<string, unknown>) =>
  "/contacts?filter=" + encodeURIComponent(JSON.stringify(filter));

/**
 * Warm split (Gavriel, 2026-12-16: "on dashboard break out warm into to group callable and No Due to Call").
 * "Warm · due to call now" = Warm leads in the Calls due list that are callable right now. It reuses the Calls due
 * loader (loadDueCalls) and rules (listDueCalls), so it matches the Calls due card's "Callable right now" Warm leads.
 * "Warm · not due yet" = every other Warm lead, so the two subrows always add up to the Warm total.
 * Reps: same scope as the Calls due card (their own leads), and the Warm total shown is their own Warm leads.
 */
const WarmSplit = ({
  label,
  all,
  total,
  isPending,
}: {
  label: string;
  all: number;
  total: number | undefined;
  isPending: boolean;
}) => {
  const { identity } = useGetIdentity();
  const admin = !!identity?.administrator;
  const me = identity?.id;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const { data } = useQuery({
    queryKey: ["due_calls", admin ? "team" : String(me)],
    enabled: me != null,
    queryFn: () => loadDueCalls(admin, me as number | string),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
  const { data: warmRows, isPending: warmPending } = useGetList<Contact>(
    "contacts",
    {
      pagination: { page: 1, perPage: 5000 },
      sort: { field: "id", order: "ASC" },
      filter: { status: "warm" },
    },
  );

  const split = useMemo(() => {
    if (!data || !warmRows) return null;
    const warm = admin
      ? warmRows
      : warmRows.filter((c) => String(c.sales_id) === String(me));
    const warmIds = new Set(warm.map((c) => String(c.id)));
    const dueNow = listDueCalls(
      data.leads,
      new Map(data.calls),
      new Set(data.booked),
      now,
      new Map(data.outcomes),
    )
      .filter((d) => d.callableNow && warmIds.has(String(d.lead.id)))
      .map((d) => d.lead.id);
    const dueSet = new Set(dueNow.map(String));
    const notDue = warm
      .map((c) => c.id)
      .filter((id) => !dueSet.has(String(id)));
    return { warmTotal: warm.length, dueNow, notDue };
  }, [data, warmRows, admin, me, now]);

  const warmTotal = admin ? (total ?? 0) : (split?.warmTotal ?? 0);
  const loading = isPending || warmPending || !split;
  const bar = (n: number, color: string) => (
    <span className="h-2 flex-1 overflow-hidden rounded-full bg-[#f0ede6]">
      <span
        className="block h-full rounded-full"
        style={{
          width: (all > 0 ? Math.max(n > 0 ? 2 : 0, (n / all) * 100) : 0) + "%",
          backgroundColor: color,
        }}
      />
    </span>
  );

  const sub = (text: string, ids: (number | string)[], testid: string) => (
    <Link
      to={contactsUrl({ status: "warm", "id@in": idsFilter(ids) })}
      data-testid={testid}
      className="my-1.5 flex items-center gap-3 ps-5 no-underline text-foreground"
    >
      <span className="w-[10.5rem] text-[13px] text-muted-foreground">
        {text}
      </span>
      {bar(ids.length, "#ecd08a")}
      <span className="w-10 text-end text-[13px] font-semibold tabular-nums">
        {loading ? "–" : ids.length}
      </span>
    </Link>
  );

  return (
    <div data-testid="warm-split">
      <Link
        to={
          admin
            ? contactsUrl({ status: "warm" })
            : contactsUrl({
                status: "warm",
                "id@in": idsFilter([
                  ...(split?.dueNow ?? []),
                  ...(split?.notDue ?? []),
                ]),
              })
        }
        data-testid="warm-total"
        className="mt-3.5 mb-1 flex items-center gap-3 no-underline text-foreground"
      >
        <span className="w-24 text-sm font-medium">{label}</span>
        {bar(warmTotal, BAR.warm)}
        <span className="w-10 text-end text-sm font-semibold tabular-nums">
          {isPending || (!admin && loading) ? "–" : warmTotal}
        </span>
      </Link>
      {sub(tx("Warm · due to call now"), split?.dueNow ?? [], "warm-due-now")}
      {sub(tx("Warm · not due yet"), split?.notDue ?? [], "warm-not-due")}
      <div className="mb-2" />
    </div>
  );
};

/** Display-only: lead count per status. One count query per status (1 row each). */
const WarmStatusRows = ({ label, all }: { label: string; all: number }) => {
  const { total, isPending } = useGetList<Contact>("contacts", {
    pagination: { page: 1, perPage: 1 },
    sort: { field: "id", order: "ASC" },
    filter: { status: "warm" },
  });
  return (
    <WarmSplit label={label} all={all} total={total} isPending={isPending} />
  );
};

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
          {tx("Leads by temperature")}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-5">
        {statuses.map((s: any) =>
          s.value === "warm" ? (
            <WarmStatusRows key={s.value} label={tx(s.label)} all={all} />
          ) : (
            <StatusCount
              key={s.value}
              value={s.value}
              label={tx(s.label)}
              all={all}
            />
          ),
        )}
      </CardContent>
    </Card>
  );
};

export const DashboardGreeting = () => {
  const { identity } = useGetIdentity();
  const hour = new Date().getHours();
  const hello =
    hour < 12
      ? tx("Good morning")
      : hour < 18
        ? tx("Good afternoon")
        : tx("Good evening");
  const first = identity?.fullName?.split(" ")[0];
  return (
    <div className="mb-5">
      <h2 className="text-[28px] font-semibold leading-tight tracking-tight">
        {first ? `${hello}, ${first}` : hello}
      </h2>
      <div className="mt-1 text-sm text-muted-foreground">
        {isRtl()
          ? new Date().toLocaleDateString("he-IL", {
              weekday: "long",
              month: "long",
              day: "numeric",
            })
          : format(new Date(), "EEEE, MMMM d")}
      </div>
    </div>
  );
};
