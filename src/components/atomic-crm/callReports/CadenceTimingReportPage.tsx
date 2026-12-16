// Call cadence timing report page (admin-only), 2026-12-16, Gavriel: "add the report to the CRM" and
// "i like this format i should be able to pull a date range but it should include future attempts and be
// based on post date". Live data through the admin-only function call_cadence_timing_data().

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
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
import { useCallReports } from "./useCallReports";
import {
  buildReport,
  etYmd,
  fmtEt,
  type AttemptKind,
  type ReportAttempt,
  type ReportData,
  type ReportLead,
} from "./cadenceTimingReport";

import { tx } from "@/components/atomic-crm/i18n/tx";

type RangePreset = "today" | "7d" | "month" | "all" | "custom";
type TimingFilter = "all" | "late" | "overdue" | "early" | "ontime";
type SortKey =
  | "lead"
  | "post"
  | "postdesc"
  | "agent"
  | "latecount"
  | "worst"
  | "a1";

const PRESETS: { key: RangePreset; label: string }[] = [
  { key: "today", label: tx("Today") },
  { key: "7d", label: tx("Last 7 days") },
  { key: "month", label: tx("This month") },
  { key: "all", label: tx("All") },
  { key: "custom", label: tx("Custom") },
];

const addDays = (ymd: string, n: number) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Inclusive [from, to] New York days for a preset; null = no bound. */
export const postRange = (
  preset: RangePreset,
  now: Date,
  custom: { from: string; to: string },
): { from: string | null; to: string | null } => {
  const today = etYmd(now);
  if (preset === "today") return { from: today, to: today };
  if (preset === "7d") return { from: addDays(today, -6), to: today };
  if (preset === "month") return { from: today.slice(0, 8) + "01", to: today };
  if (preset === "custom")
    return { from: custom.from || null, to: custom.to || null };
  return { from: null, to: null };
};

const fmt = (n: number) => n.toLocaleString("en-US");
const avg = (xs: number[]) =>
  xs.length ? Math.round(xs.reduce((s, v) => s + v, 0) / xs.length) : null;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const human = (m: number) => {
  if (m < 60) return tx("%{0} min", { 0: m });
  if (m < 1440) {
    const h = Math.floor(m / 60);
    return m % 60
      ? tx("%{0} h %{1} min", { 0: h, 1: m % 60 })
      : tx("%{0} h", { 0: h });
  }
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return h ? tx("%{0} d %{1} h", { 0: d, 1: h }) : tx("%{0} d", { 0: d });
};
const pct = (n: number, d: number) =>
  d ? Math.round((100 * n) / d) + "%" : "–";

type Stats = {
  calls: number;
  ontime: number;
  early: number;
  late: number;
  toosoon: number;
  lateMin: number[];
  overdue: number;
};
const emptyStats = (): Stats => ({
  calls: 0,
  ontime: 0,
  early: 0,
  late: 0,
  toosoon: 0,
  lateMin: [],
  overdue: 0,
});
const addAtt = (s: Stats, a: ReportAttempt) => {
  if (a.kind === "ontime") {
    s.calls++;
    s.ontime++;
  } else if (a.kind === "early") {
    s.calls++;
    s.early++;
  } else if (a.kind === "late") {
    s.calls++;
    s.late++;
    s.lateMin.push(a.minutes ?? 0);
  } else if (a.kind === "toosoon") {
    s.calls++;
    s.toosoon++;
  } else if (a.kind === "overdue") s.overdue++;
};

const KIND_CLASS: Record<AttemptKind, string> = {
  ontime: "text-muted-foreground",
  late: "text-red-600 dark:text-red-400 font-semibold",
  early: "text-emerald-600 dark:text-emerald-400 font-semibold",
  toosoon: "text-red-600 dark:text-red-400 font-semibold",
  overdue: "text-red-600 dark:text-red-400 font-semibold",
  upcoming: "text-muted-foreground",
  notneeded: "text-muted-foreground",
  invalid: "text-muted-foreground",
  dnc: "text-muted-foreground",
  stopped: "text-muted-foreground",
};

const attemptText = (a: ReportAttempt) => {
  const m = fmt(a.minutes ?? 0);
  switch (a.kind) {
    case "ontime":
      return tx("On time");
    case "late":
      return tx("%{0} min late", { 0: m });
    case "early":
      return tx("%{0} min early", { 0: m });
    case "toosoon":
      return tx("Too soon · %{0} min early", { 0: m });
    case "overdue":
      return tx("Overdue by %{0} min", { 0: m });
    case "upcoming":
      return tx("Upcoming");
    case "notneeded":
      return tx("Not needed");
    case "invalid":
      return tx("Number invalid");
    case "dnc":
      return tx("DNC");
    case "stopped":
      return "—";
  }
};

const attemptTip = (a: ReportAttempt) => {
  const m = a.minutes ?? 0;
  switch (a.kind) {
    case "ontime":
      return (
        "On time. Called " +
        fmtEt(a.calledAt!) +
        ", " +
        fmt(m) +
        " min after the window opened. Result: " +
        a.result
      );
    case "late":
      return (
        fmt(m) +
        " min (" +
        human(m) +
        ") after the due window closed. Called " +
        fmtEt(a.calledAt!) +
        ". Result: " +
        a.result
      );
    case "early":
      return (
        fmt(m) +
        " min (" +
        human(m) +
        ") before the due window opened. Called " +
        fmtEt(a.calledAt!) +
        ". Result: " +
        a.result
      );
    case "toosoon":
      return (
        "Too soon: called " +
        fmt(m) +
        " min before 4 h had passed since the previous attempt. Called " +
        fmtEt(a.calledAt!) +
        ". Result: " +
        a.result
      );
    case "overdue":
      return (
        "Not called yet. Was due " +
        a.dueLabel +
        "; the due window closed " +
        fmt(m) +
        " min (" +
        human(m) +
        ") ago."
      );
    case "upcoming":
      return "Not called yet; due " + a.dueLabel + ".";
    case "notneeded":
      return tx("The lead booked a meeting, so the cadence stopped.");
    case "invalid":
      return tx(
        "The number is flagged invalid, so the lead is out of the cadence.",
      );
    case "dnc":
      return tx("The lead is marked do not call.");
    case "stopped":
      return tx(
        "The cadence stopped at the Next steps confirmed call, so this attempt is not scheduled.",
      );
  }
};

const AttemptCell = ({ a }: { a: ReportAttempt }) => {
  const done = !!a.calledAt;
  const sub = done
    ? fmtEt(a.calledAt!) +
      " · " +
      a.result +
      (a.loggedBy ? " (by " + a.loggedBy + ")" : "")
    : a.kind === "upcoming" || a.kind === "overdue"
      ? "Due " + a.dueLabel
      : "";
  return (
    <div title={attemptTip(a)} className="min-w-[7rem]" data-kind={a.kind}>
      <div className={"whitespace-nowrap " + KIND_CLASS[a.kind]}>
        {attemptText(a)}
      </div>
      {sub ? (
        <div className="text-[11px] leading-tight text-muted-foreground">
          {sub}
        </div>
      ) : null}
    </div>
  );
};

const flagText = (l: ReportLead) => {
  const out: string[] = [];
  if (l.stoppedNextSteps)
    out.push(
      tx("Cadence stopped: next steps confirmed") +
        (l.nextStepAt
          ? " · " + tx("Next step") + " " + fmtEt(l.nextStepAt)
          : ""),
    );
  if (l.booked) out.push(tx("Booked"));
  if (l.invalid) out.push(tx("Invalid number"));
  if (l.status === "dnc") out.push(tx("DNC"));
  if (l.status === "cold") out.push(tx("Cold"));
  if (l.status === "hot") out.push("Hot");
  if (l.extraCalls) out.push(l.extraCalls + " extra call after attempt 6");
  return out.join(" · ");
};

const lateCount = (l: ReportLead) =>
  l.attempts.filter((a) => a.kind === "late" || a.kind === "overdue").length;
const worstLate = (l: ReportLead) =>
  Math.max(
    0,
    ...l.attempts.filter((a) => a.kind === "late").map((a) => a.minutes ?? 0),
  );

const selectClass = "h-8 rounded-md border bg-background px-2 text-sm";

export const CadenceTimingReportPage = () => {
  const { showAdmin, admin, on } = useCallReports();
  const [preset, setPreset] = useState<RangePreset>("all");
  const today = etYmd(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [agent, setAgent] = useState("all");
  const [timing, setTiming] = useState<TimingFilter>("all");
  const [sort, setSort] = useState<SortKey>("lead");
  const [q, setQ] = useState("");
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const data = useQuery({
    queryKey: ["call_cadence_timing_data"],
    enabled: showAdmin,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().rpc(
        "call_cadence_timing_data",
      );
      if (error) throw error;
      return data as ReportData;
    },
  });

  const leadsRaw = useMemo(
    () => (data.data ? buildReport(data.data, now) : []),
    [data.data, now],
  );
  // Resolved next-step times (linked follow-up task first), from contacts_summary.
  const nextSteps = useQuery({
    queryKey: ["contacts_next_step_times"],
    enabled: showAdmin,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("contacts_summary")
        .select("id, current_next_step_at")
        .not("current_next_step_at", "is", null);
      if (error) throw error;
      return new Map<number, string>(
        (data ?? []).map((r: { id: number; current_next_step_at: string }) => [
          r.id,
          r.current_next_step_at,
        ]),
      );
    },
  });
  const leads = useMemo(
    () =>
      leadsRaw.map((l) =>
        l.stoppedNextSteps
          ? { ...l, nextStepAt: nextSteps.data?.get(l.id) ?? null }
          : l,
      ),
    [leadsRaw, nextSteps.data],
  );

  const range = useMemo(
    () => postRange(preset, now, { from, to }),
    [preset, now, from, to],
  );

  const inRange = useMemo(
    () =>
      leads.filter(
        (l) =>
          (range.from == null || l.postDay >= range.from) &&
          (range.to == null || l.postDay <= range.to),
      ),
    [leads, range],
  );

  const agents = useMemo(
    () => Array.from(new Set(inRange.map((l) => l.agent))).sort(),
    [inRange],
  );

  const byAgent = useMemo(() => {
    const m = new Map<string, Stats>();
    for (const l of inRange) {
      if (agent !== "all" && l.agent !== agent) continue;
      if (!m.has(l.agent)) m.set(l.agent, emptyStats());
      for (const a of l.attempts) addAtt(m.get(l.agent)!, a);
    }
    return Array.from(m.entries()).sort((x, y) => x[0].localeCompare(y[0]));
  }, [inRange, agent]);

  const byAttempt = useMemo(() => {
    return [0, 1, 2, 3, 4, 5].map((i) => {
      const s = emptyStats();
      for (const l of inRange) {
        if (agent !== "all" && l.agent !== agent) continue;
        addAtt(s, l.attempts[i]);
      }
      return s;
    });
  }, [inRange, agent]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = inRange.filter((l) => {
      if (agent !== "all" && l.agent !== agent) return false;
      if (
        needle &&
        !(
          String(l.id).includes(needle) || l.name.toLowerCase().includes(needle)
        )
      )
        return false;
      if (timing === "late" && !l.attempts.some((a) => a.kind === "late"))
        return false;
      if (
        timing === "early" &&
        !l.attempts.some((a) => a.kind === "early" || a.kind === "toosoon")
      )
        return false;
      if (timing === "overdue" && !l.attempts.some((a) => a.kind === "overdue"))
        return false;
      if (timing === "ontime" && !l.attempts.some((a) => a.kind === "ontime"))
        return false;
      return true;
    });
    const s = [...list];
    const post = (l: ReportLead) => new Date(l.postAt).getTime();
    if (sort === "agent")
      s.sort((x, y) => x.agent.localeCompare(y.agent) || x.id - y.id);
    else if (sort === "post")
      s.sort((x, y) => post(x) - post(y) || x.id - y.id);
    else if (sort === "postdesc")
      s.sort((x, y) => post(y) - post(x) || y.id - x.id);
    else if (sort === "latecount")
      s.sort((x, y) => lateCount(y) - lateCount(x) || x.id - y.id);
    else if (sort === "worst")
      s.sort((x, y) => worstLate(y) - worstLate(x) || x.id - y.id);
    else if (sort === "a1")
      s.sort(
        (x, y) =>
          (y.attempts[0].kind === "late" ? (y.attempts[0].minutes ?? 0) : -1) -
            (x.attempts[0].kind === "late"
              ? (x.attempts[0].minutes ?? 0)
              : -1) || x.id - y.id,
      );
    else s.sort((x, y) => x.id - y.id);
    return s;
  }, [inRange, agent, timing, sort, q]);

  if (!on || !admin) return <Navigate to="/" replace />;

  const statsRow = (label: string, s: Stats, key: string) => (
    <TableRow key={key} data-testid="ctr-summary-row">
      <TableCell className="font-medium">{label}</TableCell>
      <TableCell className="text-end">{fmt(s.calls)}</TableCell>
      <TableCell className="text-end">
        {fmt(s.ontime) + " (" + pct(s.ontime, s.calls) + ")"}
      </TableCell>
      <TableCell className="text-end">{fmt(s.early)}</TableCell>
      <TableCell className="text-end">
        {fmt(s.late) + " (" + pct(s.late, s.calls) + ")"}
      </TableCell>
      <TableCell className="text-end">{fmt(s.toosoon)}</TableCell>
      <TableCell className="text-end">
        {s.lateMin.length
          ? tx("%{0} min", { 0: fmt(avg(s.lateMin)!) }) +
            " (" +
            human(avg(s.lateMin)!) +
            ")"
          : "–"}
      </TableCell>
      <TableCell className="text-end">
        {s.lateMin.length
          ? tx("%{0} min", { 0: fmt(median(s.lateMin)!) })
          : "–"}
      </TableCell>
      <TableCell className="text-end">{fmt(s.overdue)}</TableCell>
    </TableRow>
  );
  const totalStats = (() => {
    const t = emptyStats();
    for (const l of inRange) {
      if (agent !== "all" && l.agent !== agent) continue;
      for (const a of l.attempts) addAtt(t, a);
    }
    return t;
  })();

  const rangeText =
    range.from == null && range.to == null
      ? tx("all post dates")
      : tx("posted %{0} to %{1} (ET)", {
          0: range.from ?? "…",
          1: range.to ?? "…",
        });

  return (
    <div className="space-y-5 py-2" data-testid="cadence-timing-report">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold me-4">{tx("Cadence timing")}</h1>
        {PRESETS.map((x) => (
          <Button
            key={x.key}
            size="sm"
            variant={preset === x.key ? "default" : "outline"}
            onClick={() => setPreset(x.key)}
            data-testid={"ctr-range-" + x.key}
          >
            {tx(x.label)}
          </Button>
        ))}
        <span className="flex items-center gap-1 text-sm">
          <span className="text-muted-foreground">{tx("Post date")}</span>
          <Input
            type="date"
            aria-label={tx("Post date from")}
            value={preset === "custom" ? from : (range.from ?? "")}
            onChange={(e) => {
              setFrom(e.target.value);
              setTo(preset === "custom" ? to : (range.to ?? e.target.value));
              setPreset("custom");
            }}
            className="h-8 w-40"
            data-testid="ctr-from"
          />
          {tx("to")}
          <Input
            type="date"
            aria-label={tx("Post date to")}
            value={preset === "custom" ? to : (range.to ?? "")}
            onChange={(e) => {
              setTo(e.target.value);
              setFrom(
                preset === "custom" ? from : (range.from ?? e.target.value),
              );
              setPreset("custom");
            }}
            className="h-8 w-40"
            data-testid="ctr-to"
          />
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {tx(
          "How early, on time or late each of the six cadence calls was, in minutes, using the same marks as the lead page. Leads are filtered by post date (form fill, or when a purchased-list lead was posted), New York days; every lead in the range shows all six attempts, including future ones. Live data as of",
        )}{" "}
        {fmtEt(data.dataUpdatedAt ? new Date(data.dataUpdatedAt) : now)}.
      </p>

      {data.isError ? (
        <p className="text-sm text-red-600">
          {tx("Could not load the report.")}
        </p>
      ) : null}

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">
          {tx("Summary by sales agent")}
        </h2>
        <p className="text-xs text-muted-foreground">
          {tx("Counted by the lead's assigned agent, for leads")} {rangeText}
          {tx(
            ". Late = called after the due window closed; early = called before it opened.",
          )}
        </p>
        <div className="overflow-x-auto rounded-md border">
          <Table data-testid="ctr-by-agent">
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Agent")}</TableHead>
                <TableHead className="text-end">{tx("Calls logged")}</TableHead>
                <TableHead className="text-end">{tx("On time")}</TableHead>
                <TableHead className="text-end">{tx("Early")}</TableHead>
                <TableHead className="text-end">{tx("Late")}</TableHead>
                <TableHead className="text-end">{tx("Too soon")}</TableHead>
                <TableHead className="text-end">
                  {tx("Avg minutes late")}
                </TableHead>
                <TableHead className="text-end">
                  {tx("Median minutes late")}
                </TableHead>
                <TableHead className="text-end">
                  {tx("Attempts overdue now")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byAgent.map(([name, s]) => statsRow(name, s, name))}
              {statsRow("All agents", totalStats, "all")}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{tx("Summary by attempt")}</h2>
        <div className="overflow-x-auto rounded-md border">
          <Table data-testid="ctr-by-attempt">
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Attempt")}</TableHead>
                <TableHead className="text-end">{tx("Calls logged")}</TableHead>
                <TableHead className="text-end">{tx("On time")}</TableHead>
                <TableHead className="text-end">{tx("Early")}</TableHead>
                <TableHead className="text-end">{tx("Late")}</TableHead>
                <TableHead className="text-end">{tx("Too soon")}</TableHead>
                <TableHead className="text-end">
                  {tx("Avg minutes late")}
                </TableHead>
                <TableHead className="text-end">
                  {tx("Median minutes late")}
                </TableHead>
                <TableHead className="text-end">{tx("Overdue now")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byAttempt.map((s, i) => (
                <TableRow key={i} data-testid="ctr-attempt-row">
                  <TableCell className="font-medium">
                    {tx("Attempt")} {i + 1}
                  </TableCell>
                  <TableCell className="text-end">{fmt(s.calls)}</TableCell>
                  <TableCell className="text-end">{fmt(s.ontime)}</TableCell>
                  <TableCell className="text-end">{fmt(s.early)}</TableCell>
                  <TableCell className="text-end">
                    {fmt(s.late) + " (" + pct(s.late, s.calls) + ")"}
                  </TableCell>
                  <TableCell className="text-end">{fmt(s.toosoon)}</TableCell>
                  <TableCell className="text-end">
                    {s.lateMin.length
                      ? fmt(avg(s.lateMin)!) +
                        " min (" +
                        human(avg(s.lateMin)!) +
                        ")"
                      : "–"}
                  </TableCell>
                  <TableCell className="text-end">
                    {s.lateMin.length
                      ? tx("%{0} min", { 0: fmt(median(s.lateMin)!) })
                      : "–"}
                  </TableCell>
                  <TableCell className="text-end">{fmt(s.overdue)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">
          {tx("Every lead, attempts 1 to 6")}
        </h2>
        <p className="text-xs text-muted-foreground" data-testid="ctr-count">
          {tx("Showing")} {shown.length} {tx("of")} {inRange.length}{" "}
          {tx("leads")} {rangeText}
          {tx(". Lead numbers open the lead page.")}
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {tx("Agent")}
            <select
              className={selectClass}
              value={agent}
              onChange={(e) => setAgent(e.target.value)}
              data-testid="ctr-agent"
            >
              <option value="all">{tx("All agents")}</option>
              {agents.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {tx("Show leads with")}
            <select
              className={selectClass}
              value={timing}
              onChange={(e) => setTiming(e.target.value as TimingFilter)}
              data-testid="ctr-timing"
            >
              <option value="all">{tx("Any timing")}</option>
              <option value="late">{tx("A late call")}</option>
              <option value="overdue">{tx("An overdue attempt")}</option>
              <option value="early">{tx("An early or too-soon call")}</option>
              <option value="ontime">{tx("An on-time call")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {tx("Sort by")}
            <select
              className={selectClass}
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              data-testid="ctr-sort"
            >
              <option value="lead">{tx("Lead #")}</option>
              <option value="post">{tx("Post date (oldest first)")}</option>
              <option value="postdesc">{tx("Post date (newest first)")}</option>
              <option value="agent">{tx("Agent")}</option>
              <option value="latecount">
                {tx("Most late or overdue attempts")}
              </option>
              <option value="worst">{tx("Longest single delay")}</option>
              <option value="a1">{tx("Attempt 1 lateness")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {tx("Find lead")}
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={tx("Lead # or name")}
              className="h-8 w-44"
              data-testid="ctr-search"
            />
          </label>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setAgent("all");
              setTiming("all");
              setSort("lead");
              setQ("");
            }}
          >
            {tx("Reset")}
          </Button>
        </div>
        <div className="overflow-x-auto rounded-md border">
          <Table data-testid="ctr-leads">
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Lead #")}</TableHead>
                <TableHead>{tx("Lead")}</TableHead>
                <TableHead>
                  <button
                    type="button"
                    className="underline-offset-2 hover:underline"
                    onClick={() =>
                      setSort(sort === "postdesc" ? "post" : "postdesc")
                    }
                    title={tx("Sort by post date")}
                  >
                    {tx("Post date (ET)")}
                    {sort === "post" ? " ↑" : sort === "postdesc" ? " ↓" : ""}
                  </button>
                </TableHead>
                <TableHead>{tx("Sales agent")}</TableHead>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <TableHead key={n}>
                    {tx("Attempt")} {n}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((l) => (
                <TableRow
                  key={l.id}
                  data-testid="ctr-lead-row"
                  data-lead={l.id}
                  data-post={l.postDay}
                >
                  <TableCell>
                    <Link
                      to={"/contacts/" + l.id + "/show"}
                      className="text-primary hover:underline"
                    >
                      #{l.id}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div>{l.name}</div>
                    {flagText(l) ? (
                      <div className="text-[11px] text-muted-foreground">
                        {flagText(l)}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">
                    {fmtEt(l.postAt)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{l.agent}</TableCell>
                  {l.attempts.map((a) => (
                    <TableCell key={a.n}>
                      <AttemptCell a={a} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-1 text-xs text-muted-foreground">
        <h2 className="text-sm font-semibold text-foreground">
          {tx("How the minutes are counted")}
        </h2>
        <p>
          {tx(
            "Attempt 1: on time within 5 min of the post; late = minutes after post + 5 min.",
          )}
        </p>
        <p>
          {tx(
            'Attempt 2: on time from 4 h after attempt 1 until the end of that ET day; "Too soon" = minutes before 4 h had passed; late = minutes after midnight ET at the end of that day.',
          )}
        </p>
        <p>
          {tx(
            "Attempts 3–6: on time on the scheduled ET days (Day 1, Day 7, Day 9–10, Day 13–14); early = minutes before midnight ET at the start of the first due day; late = minutes after midnight ET at the end of the last due day.",
          )}
        </p>
        <p>
          {tx(
            'The 8 AM–8 PM lead-local calling hours are not used for these marks, the same as on the lead page. A call logged by someone other than the assigned agent shows "(by …)".',
          )}
        </p>
      </section>
    </div>
  );
};

CadenceTimingReportPage.path = "/cadence-timing";
