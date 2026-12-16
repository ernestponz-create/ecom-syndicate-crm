// Dashboard "Calls due" card (approved by Gavriel, 2026-12-15).
// Big number = leads whose next call-cadence attempt is due now (window open or overdue), with Overdue,
// Due today and Callable right now sub-numbers. Reps see their own leads; admins see the team total plus a
// per-rep breakdown (including Unassigned). Clicking a number or a rep row lists those leads.

import { useEffect, useMemo, useState } from "react";
import { useGetIdentity } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { PhoneCall } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  listDueCalls,
  type DueCall,
  type DueLead,
} from "../leadFixes/dueCalls";
import { loadDueCalls } from "../leadFixes/dueCallsData";

import { tx } from "@/components/atomic-crm/i18n/tx";

const useNow = () => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
};

const REP_ORDER = ["Devyn", "Carly", "Daphna", "Ido", "Adva"];

const leadName = (l: DueLead) =>
  [l.first_name, l.last_name && l.last_name !== "-" ? l.last_name : ""]
    .filter(Boolean)
    .join(" ")
    .trim() || "Lead #" + l.id;

const listUrl = (ids: (number | string)[]) =>
  "/contacts?filter=" +
  encodeURIComponent(
    JSON.stringify({
      "id@in": "(" + (ids.length ? ids.join(",") : "-1") + ")",
    }),
  );

type Slice = { title: string; items: DueCall[] };

export const DueCallsCard = () => {
  const { identity } = useGetIdentity();
  const admin = !!identity?.administrator;
  const me = identity?.id;
  const now = useNow();
  const [slice, setSlice] = useState<Slice | null>(null);
  const { data, isPending, isError } = useQuery({
    queryKey: ["due_calls", admin ? "team" : String(me)],
    enabled: me != null,
    queryFn: () => loadDueCalls(admin, me as number | string),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });

  const due = useMemo(
    () =>
      data
        ? listDueCalls(
            data.leads,
            new Map(data.calls),
            new Set(data.booked),
            now,
            new Map(data.outcomes),
          )
        : [],
    [data, now],
  );

  if (!identity) return null;

  const overdue = due.filter((d) => d.overdue);
  const dueToday = due.filter((d) => !d.overdue);
  const callable = due.filter((d) => d.callableNow);

  const reps: { key: string; name: string; items: DueCall[] }[] = [];
  if (admin && data) {
    const byRep = new Map<string, DueCall[]>();
    for (const d of due) {
      const k =
        d.lead.sales_id == null ? "unassigned" : String(d.lead.sales_id);
      if (!byRep.has(k)) byRep.set(k, []);
      byRep.get(k)!.push(d);
    }
    const named = Object.entries(data.repNames);
    for (const first of REP_ORDER) {
      const hit = named.find(([, n]) => n.split(" ")[0] === first);
      if (hit)
        reps.push({ key: hit[0], name: first, items: byRep.get(hit[0]) ?? [] });
    }
    for (const [k, items] of byRep)
      if (k !== "unassigned" && !reps.some((r) => r.key === k))
        reps.push({ key: k, name: data.repNames[k] ?? "Rep #" + k, items });
    reps.push({
      key: "unassigned",
      name: "Unassigned",
      items: byRep.get("unassigned") ?? [],
    });
  }

  const sub = (
    label: string,
    items: DueCall[],
    cls: string,
    testid: string,
  ) => (
    <button
      type="button"
      data-testid={testid}
      onClick={() => setSlice({ title: label, items })}
      className="flex flex-col items-start rounded-lg border px-3 py-2 text-start hover:bg-muted"
    >
      <span className={"text-2xl font-semibold tabular-nums " + cls}>
        {items.length}
      </span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </button>
  );

  return (
    <Card className="mt-4 gap-2 py-5 shadow-xs" data-testid="due-calls-card">
      <CardHeader className="px-5">
        <CardTitle className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          <PhoneCall className="size-4" />
          {tx("Calls due")}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-5">
        {isPending || isError || !data ? (
          <div className="text-sm text-muted-foreground">
            {isError ? tx("Could not load calls due.") : tx("Loading…")}
          </div>
        ) : (
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-8">
            <div className="flex flex-wrap items-end gap-4">
              <button
                type="button"
                data-testid="due-calls-total"
                onClick={() => setSlice({ title: tx("Calls due"), items: due })}
                className="flex flex-col items-start rounded-lg px-1 text-start hover:bg-muted"
                title={tx("Show these leads")}
              >
                <span className="text-5xl font-semibold tracking-tight tabular-nums">
                  {due.length}
                </span>
                <span className="text-xs text-muted-foreground">
                  {admin
                    ? tx("leads due now · whole team")
                    : tx("of your leads due now")}
                </span>
              </button>
              <div className="flex gap-2">
                {sub(
                  tx("Overdue"),
                  overdue,
                  "text-red-700",
                  "due-calls-overdue",
                )}
                {sub(
                  tx("Due today"),
                  dueToday,
                  "text-sky-900",
                  "due-calls-today",
                )}
                {sub(
                  tx("Callable right now"),
                  callable,
                  "text-emerald-700",
                  "due-calls-callable",
                )}
              </div>
            </div>
            {admin && (
              <div
                className="flex-1 md:max-w-sm md:border-s md:ps-6"
                data-testid="due-calls-by-rep"
              >
                <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {tx("By rep")}
                </div>
                <div className="grid grid-cols-2 gap-x-6">
                  {reps.map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      data-testid={"due-calls-rep-" + r.name}
                      onClick={() =>
                        setSlice({
                          title: tx("Calls due · %{0}", { 0: r.name }),
                          items: r.items,
                        })
                      }
                      className="flex items-center justify-between rounded px-2 py-1 text-sm hover:bg-muted"
                    >
                      <span>{tx(r.name)}</span>
                      <span className="flex items-center gap-1.5">
                        <span className="font-semibold tabular-nums">
                          {r.items.length}
                        </span>
                        {r.items.some((d) => d.overdue) && (
                          <span
                            className="rounded-full bg-red-100 px-1.5 text-[11px] font-semibold text-red-700"
                            title={tx("%{0} overdue", {
                              0: r.items.filter((d) => d.overdue).length,
                            })}
                          >
                            {r.items.filter((d) => d.overdue).length}{" "}
                            {tx("late")}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>

      <Dialog open={!!slice} onOpenChange={(o) => !o && setSlice(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle data-testid="due-calls-list-title">
              {slice?.title} ({slice?.items.length ?? 0})
            </DialogTitle>
          </DialogHeader>
          {slice && slice.items.length === 0 && (
            <div className="text-sm text-muted-foreground">
              {tx("No leads here.")}
            </div>
          )}
          <ul className="divide-y" data-testid="due-calls-list">
            {slice?.items.map((d) => {
              const rep =
                d.lead.sales_id == null
                  ? tx("Unassigned")
                  : (data?.repNames[String(d.lead.sales_id)] ?? "");
              return (
                <li
                  key={String(d.lead.id)}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                  data-contact-id={String(d.lead.id)}
                >
                  <Link
                    to={"/contacts/" + d.lead.id + "/show"}
                    className="font-medium hover:underline"
                  >
                    {leadName(d.lead)}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    #{d.lead.id}
                  </span>
                  <span
                    className={
                      "rounded-md px-2 py-0.5 text-[11.5px] font-bold text-white " +
                      (d.overdue ? "bg-red-700" : "bg-sky-900")
                    }
                  >
                    {d.reason}
                  </span>
                  <span
                    className={
                      "text-xs " +
                      (d.callableNow
                        ? "text-emerald-700"
                        : "text-muted-foreground")
                    }
                  >
                    {d.callableNow ? tx("Callable now") : d.notCallableReason}
                  </span>
                  {admin && (
                    <span className="ms-auto text-xs text-muted-foreground">
                      {rep}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {slice && slice.items.length > 0 && (
            <Link
              to={listUrl(slice.items.map((d) => d.lead.id))}
              data-testid="due-calls-open-list"
              className="text-sm font-medium text-primary hover:underline"
              onClick={() => setSlice(null)}
            >
              {tx("Open these leads in the contacts list →")}
            </Link>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
};
