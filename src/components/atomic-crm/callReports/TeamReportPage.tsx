import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { fmtDuration, rangeFor, type RangeKey } from "./callReportsFlag";
import { useCallReports } from "./useCallReports";

type PersonRow = {
  sales_id: number;
  name: string;
  active_days: number;
  calls: number;
  calls_per_day: number;
  answered: number;
  connect_rate: number | null;
  talk_seconds: number;
  avg_talk_seconds: number;
  leads_worked: number;
  booked: number;
  missing_outcomes: number;
};
type FunnelRow = { step: string; label: string; leads: number; sort: number };

const RANGES: { key: RangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "custom", label: "Custom" },
];

const todayYmd = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

export const TeamReportPage = () => {
  const { showAdmin, admin, on, settings } = useCallReports();
  const [range, setRange] = useState<RangeKey>("7d");
  const [from, setFrom] = useState(todayYmd());
  const [to, setTo] = useState(todayYmd());
  const [person, setPerson] = useState<number | null>(null);

  const r = useMemo(
    () => rangeFor(range, new Date(), { from, to }),
    [range, from, to],
  );

  const enabled = showAdmin;
  const rows = useQuery({
    queryKey: ["call_team_report", r.from, r.to],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().rpc(
        "call_team_report",
        {
          p_from: r.from,
          p_to: r.to,
        },
      );
      if (error) throw error;
      return (data ?? []) as PersonRow[];
    },
  });
  const funnel = useQuery({
    queryKey: ["call_funnel", r.from, r.to, person],
    enabled,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().rpc("call_funnel", {
        p_from: r.from,
        p_to: r.to,
        p_sales_id: person,
      });
      if (error) throw error;
      return (data ?? []) as FunnelRow[];
    },
  });

  if (!on || !admin) return <Navigate to="/" replace />;

  const max = Math.max(1, ...(funnel.data ?? []).map((f) => f.leads));
  const shown = (rows.data ?? []).filter(
    (p) => person == null || p.sales_id === person,
  );
  const personName = rows.data?.find((p) => p.sales_id === person)?.name;
  const totals = shown.reduce(
    (t, p) => ({
      calls: t.calls + p.calls,
      answered: t.answered + p.answered,
      talk: t.talk + Number(p.talk_seconds),
      booked: t.booked + p.booked,
      missing: t.missing + p.missing_outcomes,
    }),
    { calls: 0, answered: 0, talk: 0, booked: 0, missing: 0 },
  );

  return (
    <div className="space-y-4 py-2" data-testid="team-report">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold mr-4">Team report</h1>
        {RANGES.map((x) => (
          <Button
            key={x.key}
            size="sm"
            variant={range === x.key ? "default" : "outline"}
            onClick={() => setRange(x.key)}
          >
            {x.label}
          </Button>
        ))}
        {range === "custom" && (
          <span className="flex items-center gap-1 text-sm">
            <Input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 w-40"
            />
            to
            <Input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 w-40"
            />
          </span>
        )}
        <select
          className="h-8 rounded-md border bg-background px-2 text-sm"
          value={person ?? ""}
          onChange={(e) =>
            setPerson(e.target.value ? Number(e.target.value) : null)
          }
          aria-label="Person"
        >
          <option value="">Everyone</option>
          {(rows.data ?? []).map((p) => (
            <option key={p.sales_id} value={p.sales_id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <p className="text-xs text-muted-foreground">
        Admins only. Times in New York time. A call counts as answered from{" "}
        {settings?.min_talk_seconds ?? 10}s of talk time (shorter pick-ups are
        mostly voicemail greetings). "Booked" = Booked call outcomes.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Lead funnel{personName ? `: ${personName}` : ""}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {(funnel.data ?? []).map((f) => (
            <div key={f.step} className="flex items-center gap-3 text-sm">
              <span className="w-44 shrink-0">{f.label}</span>
              <div className="h-5 flex-1 rounded bg-muted">
                <div
                  className="h-5 rounded bg-primary/70"
                  style={{ width: `${(100 * f.leads) / max}%` }}
                />
              </div>
              <span className="w-10 text-right tabular-nums">{f.leads}</span>
            </div>
          ))}
          {funnel.error && (
            <p className="text-sm text-destructive">
              {(funnel.error as Error).message}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Per person</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Calls / day</TableHead>
                <TableHead className="text-right">Connect rate</TableHead>
                <TableHead className="text-right">Talk time</TableHead>
                <TableHead className="text-right">Avg talk</TableHead>
                <TableHead className="text-right">Leads worked</TableHead>
                <TableHead className="text-right">Booked</TableHead>
                <TableHead className="text-right">Missing outcomes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((p) => (
                <TableRow
                  key={p.sales_id}
                  className="cursor-pointer"
                  onClick={() =>
                    setPerson(person === p.sales_id ? null : p.sales_id)
                  }
                >
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.calls}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.calls_per_day}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.connect_rate == null ? "–" : `${p.connect_rate}%`}
                    <span className="text-muted-foreground">
                      {" "}
                      ({p.answered})
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {fmtDuration(Number(p.talk_seconds))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {fmtDuration(p.avg_talk_seconds)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.leads_worked}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.booked}
                  </TableCell>
                  <TableCell
                    className={`text-right tabular-nums ${p.missing_outcomes ? "text-destructive font-semibold" : ""}`}
                  >
                    {p.missing_outcomes}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="font-semibold">
                <TableCell>Total</TableCell>
                <TableCell className="text-right tabular-nums">
                  {totals.calls}
                </TableCell>
                <TableCell />
                <TableCell className="text-right tabular-nums">
                  {totals.calls
                    ? `${Math.round((100 * totals.answered) / totals.calls)}%`
                    : "–"}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {fmtDuration(totals.talk)}
                </TableCell>
                <TableCell />
                <TableCell />
                <TableCell className="text-right tabular-nums">
                  {totals.booked}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {totals.missing}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          {rows.error && (
            <p className="text-sm text-destructive">
              {(rows.error as Error).message}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            Calls / day counts only days the person made calls. Click a row for
            that person's funnel.
          </p>
        </CardContent>
      </Card>
    </div>
  );
};
TeamReportPage.path = "/team-report";
