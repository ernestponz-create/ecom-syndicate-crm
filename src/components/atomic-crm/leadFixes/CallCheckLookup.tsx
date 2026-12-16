// Call check (approved by Gavriel 2026-12-15, "Yes, build it"): look up a lead by phone number and show
// everything that happened to it, oldest first, with times in ET (and the lead's local time).
// Gavriel, 2026-12-15: "update call check page i should be able to input a number and it give me a
// timeline of what happened with that lead time posted time clian first call by who etc".
// Admin-only (call data is admin-only). Read-only: only SELECTs and the admin-only contact_pbx_calls RPC.
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarCheck,
  FileText,
  Mail,
  PhoneIncoming,
  PhoneOutgoing,
  Search,
  StickyNote,
  UserCheck,
  UserX,
  Flag,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { PlayButton } from "../callReports/CallHistoryTab";
import { timezoneForPhone } from "./phoneTimezone";

import { tx, dateLocale } from "@/components/atomic-crm/i18n/tx";

const ET = "America/New_York";

/** Same rule as the database function esy_phone_key: digits only; US numbers drop the leading 1. */
export const phoneKey = (raw: string): string | null => {
  const d = (raw ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 11 && d.startsWith("1")) return d.slice(1);
  return d;
};

const fmtIn = (iso: string, tz: string, withDate = true) =>
  new Date(iso).toLocaleString(dateLocale(), {
    timeZone: tz,
    ...(withDate ? { weekday: "short", month: "short", day: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
  });

const fmtEt = (iso: string) => fmtIn(iso, ET) + " ET";

const zoneShort = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
    .formatToParts(new Date(iso))
    .find((p) => p.type === "timeZoneName")?.value ?? "";

/** "3 min 12 sec", "1 h 20 min", "2 days 3 h" */
export const fmtSpan = (ms: number): string => {
  const neg = ms < 0;
  const s = Math.round(Math.abs(ms) / 1000);
  let out: string;
  if (s < 60) out = s + " sec";
  else if (s < 3600) {
    const m = Math.floor(s / 60);
    out = s % 60 ? m + " min " + (s % 60) + " sec" : m + " min";
  } else if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    out = m ? h + " h " + m + " min" : h + " h";
  } else {
    const d = Math.floor(s / 86400);
    const h = Math.round((s % 86400) / 3600);
    out = (d === 1 ? "1 day" : d + " days") + (h ? " " + h + " h" : "");
  }
  return (neg ? "-" : "") + out;
};

const fmtTalk = (sec: number) => {
  if (!sec) return tx("no talk time");
  if (sec < 60) return sec + " sec talk";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m + " min" + (s ? " " + s + " sec" : "") + " talk";
};

type Contact = {
  id: number;
  first_name: string | null;
  last_name: string | null;
  sales_id: number | null;
  status: string | null;
  lead_source: string | null;
  tags: (number | string)[] | null;
  submitted_at: string | null;
  first_seen: string | null;
  phone_jsonb: { number?: string; type?: string }[] | null;
  phone_invalid: boolean | null;
};
type Sale = { id: number; first_name: string | null; last_name: string | null };
type Claim = {
  id: number;
  sales_id: number | null;
  actor_sales_id: number | null;
  outcome: "claimed" | "assigned" | "lost_race" | "expired" | "block_cleared";
  at: string;
};
type Pbx = {
  uniqueid: string;
  started_at: string;
  extension: string | null;
  direction: string;
  dst: string | null;
  disposition: string | null;
  billsec: number | null;
  cdr_key: string | null;
};
type Result = {
  id: number;
  sales_id: number | null;
  result: string;
  note: string | null;
  called_at: string;
  next_step_at: string | null;
};
type Outcome = {
  id: number;
  sales_id: number | null;
  call_uniqueid: string | null;
  outcome: string;
  meeting_at: string | null;
  callback_at: string | null;
  next_step_at?: string | null;
  note: string | null;
  created_at: string;
};
type Note = { id: number; sales_id: number | null; text: string; date: string };
type Meeting = {
  id: number;
  event_name: string | null;
  start_time: string | null;
  status: string | null;
  created_at: string;
};
type PanelCall = { call_uniqueid: string; result: string; can_play: boolean };

const RESULT_LABEL: Record<string, string> = {
  no_answer: tx("No answer"),
  voicemail: tx("Voicemail"),
  reached: tx("Reached"),
  invalid: tx("Wrong / disconnected number"),
  next_steps_confirmed: tx("Next steps agreed"),
};
const OUTCOME_LABEL: Record<string, string> = {
  booked: tx("Booked"),
  call_back: tx("Call back"),
  next_steps_agreed: tx("Next steps agreed"),
  not_interested: tx("Not interested"),
  wrong_number: tx("Wrong number"),
};
const STATUS_LABEL: Record<string, string> = {
  cold: tx("Cold"),
  warm: tx("Warm"),
  hot: tx("Hot"),
  dnc: tx("DNC"),
};
const SOURCE_LABEL: Record<string, string> = {
  "meta-instant-form": tx("Meta instant form"),
  "meta-volume": tx("Meta lead form"),
  quiz: tx("Website quiz / form"),
};

const name = (c: { first_name: string | null; last_name: string | null }) =>
  [c.first_name, c.last_name]
    .filter((x) => x && x !== "-")
    .join(" ")
    .trim();

const sb = () => getSupabaseClient();

async function findContacts(key: string): Promise<Contact[]> {
  const { data: keys, error } = await sb()
    .from("contact_phone_keys")
    .select("contact_id")
    .eq("phone_key", key);
  if (error) throw error;
  const ids = [...new Set((keys ?? []).map((k) => k.contact_id as number))];
  if (!ids.length) return [];
  const { data, error: e2 } = await sb()
    .from("contacts_app")
    .select(
      "id, first_name, last_name, sales_id, status, lead_source, tags, submitted_at, first_seen, phone_jsonb, phone_invalid",
    )
    .in("id", ids)
    .order("id");
  if (e2) throw e2;
  return (data ?? []) as Contact[];
}

type LeadData = {
  claims: Claim[];
  pbx: Pbx[];
  panel: PanelCall[];
  results: Result[];
  outcomes: Outcome[];
  notes: Note[];
  meetings: Meeting[];
  sales: Sale[];
  ext: { extension: string; sales_id: number }[];
};

async function loadLead(c: Contact): Promise<LeadData> {
  const id = c.id;
  const keys = [
    ...new Set(
      (c.phone_jsonb ?? [])
        .map((p) => phoneKey(p.number ?? ""))
        .filter((k): k is string => !!k),
    ),
  ];
  const [claims, pbx, panel, results, outcomes, notes, meetings, sales, ext] =
    await Promise.all([
      sb().from("lead_claims").select("*").eq("contact_id", id).order("at"),
      keys.length
        ? sb()
            .from("pbx_calls")
            .select(
              "uniqueid, started_at, extension, direction, dst, disposition, billsec, cdr_key",
            )
            .in("dst_key", keys)
            .in("direction", ["outbound", "inbound"])
            .order("started_at")
        : Promise.resolve({ data: [], error: null }),
      sb().rpc("contact_pbx_calls", { p_contact_id: id }),
      sb()
        .from("call_results")
        .select("*")
        .eq("contact_id", id)
        .order("called_at"),
      sb()
        .from("call_outcomes")
        .select("*")
        .eq("contact_id", id)
        .order("created_at"),
      sb()
        .from("contact_notes")
        .select("id, sales_id, text, date")
        .eq("contact_id", id)
        .order("date"),
      sb()
        .from("meetings")
        .select("*")
        .eq("contact_id", id)
        .order("created_at"),
      sb().from("sales").select("id, first_name, last_name"),
      sb().from("sales_extensions").select("extension, sales_id"),
    ]);
  for (const r of [claims, pbx, results, outcomes, notes, meetings, sales, ext])
    if (r.error) throw r.error;
  return {
    claims: (claims.data ?? []) as Claim[],
    pbx: (pbx.data ?? []) as Pbx[],
    panel: (panel.error ? [] : (panel.data ?? [])) as PanelCall[],
    results: (results.data ?? []) as Result[],
    outcomes: (outcomes.data ?? []) as Outcome[],
    notes: (notes.data ?? []) as Note[],
    meetings: (meetings.data ?? []) as Meeting[],
    sales: (sales.data ?? []) as Sale[],
    ext: (ext.data ?? []) as { extension: string; sales_id: number }[],
  };
}

type EvKind =
  | "posted"
  | "arrived"
  | "claim"
  | "call"
  | "result"
  | "outcome"
  | "note"
  | "email"
  | "meeting";

type Ev = {
  key: string;
  at: string;
  kind: EvKind;
  title: string;
  lines: string[];
  tone?: "ok" | "bad" | "neutral";
  play?: string;
  inbound?: boolean;
};

const H3 = 3 * 3600_000;
const ms = (s: string) => new Date(s).getTime();

function buildEvents(c: Contact, d: LeadData) {
  const salesName = (id: number | null | undefined) => {
    if (id == null) return null;
    const s = d.sales.find((x) => x.id === id);
    return s ? name(s) : "User #" + id;
  };
  const extOwner = (ext: string | null) => {
    if (!ext) return null;
    const m = d.ext.find((e) => e.extension === ext);
    return m ? salesName(m.sales_id) : null;
  };

  const events: Ev[] = [];
  // Gavriel, 2026-12-15: "leave out the when it hit the form fill and just show when it hit the crm
  // in the gui but store the information as is". The screen uses the CRM arrival time (first_seen);
  // the form time (submitted_at) stays stored and unchanged, it is just not shown here.
  const reachedCrmAt = c.first_seen ?? c.submitted_at;
  const reachedFallback = !c.first_seen && !!c.submitted_at;
  const tags = (c.tags ?? []).map(String);
  const sourceText = c.lead_source
    ? (SOURCE_LABEL[c.lead_source] ?? c.lead_source)
    : tags.includes("9")
      ? "Calendly booking"
      : tags.includes("6") || tags.includes("7")
        ? "Website form"
        : "Not recorded (no form source on the lead)";
  if (reachedCrmAt)
    events.push({
      key: "arrived",
      at: reachedCrmAt,
      kind: "arrived",
      title: tx("Lead reached the CRM"),
      lines: [
        "Source: " + sourceText,
        ...(reachedFallback
          ? ["No CRM arrival time is stored, so the form time is used instead."]
          : []),
      ],
    });

  for (const cl of d.claims) {
    const owner = salesName(cl.sales_id) ?? "someone";
    const actor = salesName(cl.actor_sales_id);
    let title = "";
    let tone: Ev["tone"] = "neutral";
    if (cl.outcome === "claimed") title = "Claimed by " + owner;
    else if (cl.outcome === "assigned")
      title = (actor ?? "Someone") + " assigned the lead to " + owner;
    else if (cl.outcome === "lost_race")
      title =
        (actor ?? "Someone") +
        " tried to claim it, but " +
        owner +
        " already had it";
    else if (cl.outcome === "block_cleared")
      title =
        (actor ?? "An admin") +
        " assigned the lead to " +
        owner +
        ": block cleared, " +
        owner +
        " can claim it again";
    else if (cl.outcome === "expired") {
      title =
        "Returned to Unassigned: " +
        owner +
        " did not log a call attempt in time";
      tone = "bad";
    }
    events.push({
      key: "claim-" + cl.id,
      at: cl.at,
      kind: "claim",
      title,
      lines: [],
      tone,
    });
  }

  // One row per phone-system call (the PBX writes several legs per call): keep the answered leg.
  const byUid = new Map<string, Pbx>();
  for (const p of d.pbx) {
    const cur = byUid.get(p.uniqueid);
    const better =
      !cur ||
      (p.disposition === "ANSWERED" && cur.disposition !== "ANSWERED") ||
      ((p.disposition === "ANSWERED") === (cur.disposition === "ANSWERED") &&
        (p.billsec ?? 0) > (cur.billsec ?? 0));
    if (better) byUid.set(p.uniqueid, p);
    if (cur && (p.cdr_key ?? "").endsWith("/VoiceMail"))
      byUid.set(p.uniqueid, { ...byUid.get(p.uniqueid)!, cdr_key: p.cdr_key });
  }
  const calls = [...byUid.values()].sort(
    (a, b) => ms(a.started_at) - ms(b.started_at),
  );
  const panel = new Map(d.panel.map((p) => [p.call_uniqueid, p]));

  // Attach each logged result to the closest call (within 3 h), each result used once.
  const usedResults = new Set<number>();
  const resultFor = new Map<string, Result>();
  for (const call of calls) {
    let best: Result | null = null;
    let bestD = H3 + 1;
    for (const r of d.results) {
      if (usedResults.has(r.id)) continue;
      const dd = Math.abs(ms(r.called_at) - ms(call.started_at));
      if (dd <= H3 && dd < bestD) {
        best = r;
        bestD = dd;
      }
    }
    if (best) {
      usedResults.add(best.id);
      resultFor.set(call.uniqueid, best);
    }
  }

  let attempt = 0;
  for (const call of calls) {
    const inbound = call.direction === "inbound";
    if (!inbound) attempt++;
    const talk = call.billsec ?? 0;
    const toVm =
      (call.cdr_key ?? "").endsWith("/VoiceMail") ||
      (inbound && (call.dst ?? "").startsWith("vm"));
    const logged = resultFor.get(call.uniqueid);
    const connected = call.disposition === "ANSWERED" && talk > 0 && !toVm;
    // Plain verdict for the call: the rep's logged result when there is one, otherwise what the phone log shows.
    let verdict: string;
    if (logged)
      verdict = (RESULT_LABEL[logged.result] ?? logged.result).toLowerCase();
    else if (!connected) verdict = "not answered";
    else if (talk < 10) verdict = "connected, hung up quickly";
    else verdict = "connected (no result logged)";
    const good = logged
      ? logged.result === "reached" || logged.result === "next_steps_confirmed"
      : connected && talk >= 10;
    let phoneSays: string;
    if (toVm) phoneSays = "went to our voicemail";
    else if (call.disposition === "ANSWERED" && talk > 0)
      phoneSays = talk >= 10 ? "connected" : "connected, hung up quickly";
    else if (call.disposition === "BUSY") phoneSays = "busy";
    else if (call.disposition === "FAILED") phoneSays = "call failed";
    else phoneSays = "not answered";
    const who = inbound
      ? call.extension
        ? (extOwner(call.extension) ?? "ext " + call.extension)
        : null
      : (extOwner(call.extension) ?? "unknown rep");
    const lines: string[] = [];
    lines.push(
      (inbound ? "They called us" : "We called") +
        (who ? " · " + who : "") +
        (call.extension ? " (ext " + call.extension + ")" : "") +
        " · Phone log: " +
        phoneSays +
        " · " +
        fmtTalk(talk),
    );
    if (logged) {
      lines.push(
        "Result logged: " +
          (RESULT_LABEL[logged.result] ?? logged.result) +
          " by " +
          (salesName(logged.sales_id) ?? "unknown") +
          " at " +
          fmtIn(logged.called_at, ET, false) +
          " ET" +
          (logged.note ? " · Note: " + logged.note : "") +
          (logged.next_step_at
            ? " · Next step: " + fmtEt(logged.next_step_at)
            : ""),
      );
    } else if (!inbound) {
      lines.push("No result logged for this call.");
    }
    for (const o of d.outcomes.filter(
      (o) => o.call_uniqueid === call.uniqueid,
    )) {
      lines.push(outcomeText(o, salesName));
    }
    const p = panel.get(call.uniqueid);
    events.push({
      key: "call-" + call.uniqueid,
      at: call.started_at,
      kind: "call",
      inbound,
      title: inbound
        ? "Incoming call from the lead" + (toVm ? " (voicemail)" : "")
        : "Call attempt " + attempt + " · " + verdict,
      lines,
      tone: good ? "ok" : "neutral",
      play: p?.can_play ? call.uniqueid : undefined,
    });
  }

  for (const r of d.results.filter((r) => !usedResults.has(r.id)))
    events.push({
      key: "result-" + r.id,
      at: r.called_at,
      kind: "result",
      title:
        "Result logged without a matching phone-system call: " +
        (RESULT_LABEL[r.result] ?? r.result),
      lines: [
        "By " +
          (salesName(r.sales_id) ?? "unknown") +
          (r.note ? " · Note: " + r.note : ""),
        ...(r.next_step_at ? ["Next step: " + fmtEt(r.next_step_at)] : []),
      ],
    });

  const callIds = new Set(calls.map((c) => c.uniqueid));
  for (const o of d.outcomes.filter(
    (o) => !o.call_uniqueid || !callIds.has(o.call_uniqueid),
  ))
    events.push({
      key: "outcome-" + o.id,
      at: o.created_at,
      kind: "outcome",
      title: "Outcome: " + (OUTCOME_LABEL[o.outcome] ?? o.outcome),
      lines: [outcomeText(o, salesName, false)],
      tone:
        o.outcome === "booked"
          ? "ok"
          : o.outcome === "not_interested"
            ? "bad"
            : "neutral",
    });

  for (const n of d.notes) {
    const t = n.text ?? "";
    if (
      /^(Landing page form submission|Estimated monthly revenue:)/.test(
        t.trim(),
      )
    )
      continue;
    const email = /^\*\*✉️ Email sent:\*\*/.test(t.trim());
    const first = t.trim().split("\n")[0].replace(/\*\*/g, "");
    events.push({
      key: "note-" + n.id,
      at: n.date,
      kind: email ? "email" : "note",
      title: email
        ? first
        : "Note added" + (n.sales_id ? " by " + salesName(n.sales_id) : ""),
      lines: email
        ? []
        : [
            t.length > 400 ? t.slice(0, 400) + "…" : t,
            ...(n.sales_id ? [] : ["Author not recorded"]),
          ],
    });
  }

  for (const m of d.meetings)
    events.push({
      key: "meeting-" + m.id,
      at: m.created_at,
      kind: "meeting",
      title:
        "Meeting booked on Calendly" +
        (m.status && m.status !== "active" ? " (" + m.status + ")" : ""),
      lines: [
        (m.event_name ?? "Meeting") +
          (m.start_time ? " · starts " + fmtEt(m.start_time) : ""),
      ],
      tone: "ok",
    });

  events.sort((a, b) => ms(a.at) - ms(b.at));

  // Response speed
  const firstOut = calls.find((x) => x.direction === "outbound") ?? null;
  const firstClaim =
    d.claims.find((x) => x.outcome === "claimed" || x.outcome === "assigned") ??
    null;
  return {
    events,
    reachedCrmAt,
    reachedFallback,
    firstOut,
    firstClaim,
    extOwner,
    salesName,
    calls,
  };
}

function outcomeText(
  o: Outcome,
  salesName: (id: number | null | undefined) => string | null,
  withLabel = true,
) {
  const parts = [
    (withLabel ? "Outcome: " + (OUTCOME_LABEL[o.outcome] ?? o.outcome) : "") +
      (withLabel ? " · " : "") +
      "by " +
      (salesName(o.sales_id) ?? "unknown") +
      (withLabel ? " at " + fmtIn(o.created_at, ET, false) + " ET" : ""),
  ];
  if (o.meeting_at) parts.push("meeting " + fmtEt(o.meeting_at));
  if (o.callback_at) parts.push("call back " + fmtEt(o.callback_at));
  if (o.next_step_at) parts.push("next step " + fmtEt(o.next_step_at));
  if (o.note) parts.push("Note: " + o.note);
  return parts.join(" · ");
}

const ICONS: Record<EvKind, typeof Search> = {
  posted: FileText,
  arrived: FileText,
  claim: UserCheck,
  call: PhoneOutgoing,
  result: Flag,
  outcome: Flag,
  note: StickyNote,
  email: Mail,
  meeting: CalendarCheck,
};

const LeadTimeline = ({ contact }: { contact: Contact }) => {
  const { data, isPending, error } = useQuery({
    queryKey: ["call_check_lookup_lead", contact.id],
    queryFn: () => loadLead(contact),
    staleTime: 30_000,
    retry: false,
  });
  const built = useMemo(
    () => (data ? buildEvents(contact, data) : null),
    [data, contact],
  );
  const phone = contact.phone_jsonb?.[0]?.number ?? null;
  const tz = timezoneForPhone(phone);

  if (isPending)
    return (
      <p className="text-sm text-muted-foreground">
        {tx("Loading the lead's history…")}
      </p>
    );
  if (error || !built)
    return (
      <p className="text-sm text-red-700">
        {tx("Could not load this lead's history:")} {(error as Error)?.message}
      </p>
    );

  const {
    events,
    reachedCrmAt,
    reachedFallback,
    firstOut,
    firstClaim,
    extOwner,
    salesName,
  } = built;
  const localOf = (iso: string) =>
    tz && tz !== ET
      ? fmtIn(iso, tz, false) + " " + zoneShort(iso, tz) + " lead time"
      : null;

  const speed = (
    label: string,
    from: string | null,
    fromText: string,
    testid: string,
  ) => {
    if (!from)
      return (
        <div className="rounded-md border p-3" data-testid={testid}>
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="font-medium">{fromText}</div>
        </div>
      );
    if (!firstOut)
      return (
        <div className="rounded-md border p-3" data-testid={testid}>
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="font-medium">
            {tx("No call from the phone system yet")}
          </div>
        </div>
      );
    const gap = ms(firstOut.started_at) - ms(from);
    const onTime = gap <= 5 * 60_000;
    return (
      <div className="rounded-md border p-3" data-testid={testid}>
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-semibold">
            {gap < 0 ? tx("Called before") : fmtSpan(gap)}
          </span>
          <Badge
            className={
              onTime
                ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-100"
                : "bg-red-100 text-red-800 hover:bg-red-100"
            }
          >
            {onTime ? tx("On time (within 5 min)") : tx("Late (over 5 min)")}
          </Badge>
        </div>
        <div className="text-xs text-muted-foreground">{fromText}</div>
      </div>
    );
  };

  const owner = salesName(contact.sales_id);

  return (
    <div
      className="flex flex-col gap-4"
      data-testid="lookup-lead"
      data-contact-id={contact.id}
    >
      <div className="rounded-lg border p-4" data-testid="lookup-identity">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xl font-semibold">
            {name(contact) || "Lead #" + contact.id}
          </span>
          <span className="text-sm text-muted-foreground">#{contact.id}</span>
          <Badge variant="secondary">
            {STATUS_LABEL[contact.status ?? ""] ?? contact.status}
          </Badge>
          {contact.phone_invalid && (
            <Badge variant="destructive">{tx("Phone marked invalid")}</Badge>
          )}
          <Link
            className="ms-auto text-sm underline"
            to={"/contacts/" + contact.id + "/show"}
          >
            {tx("Open lead page")}
          </Link>
        </div>
        <div className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div>
            <span className="text-muted-foreground">{tx("Phone:")} </span>
            {(contact.phone_jsonb ?? [])
              .map((p) => (p.number ?? "").replace(/^p:/, ""))
              .join(", ") || "none"}
          </div>
          <div>
            <span className="text-muted-foreground">{tx("Assigned to:")} </span>
            {owner ?? tx("Unassigned")}
          </div>
          <div>
            <span className="text-muted-foreground">
              {tx("Lead's time zone:")}{" "}
            </span>
            {tz
              ? tz.replace("_", " ") +
                " (now " +
                fmtIn(new Date().toISOString(), tz, false) +
                " " +
                zoneShort(new Date().toISOString(), tz) +
                ")"
              : "unknown"}
          </div>
          <div>
            <span className="text-muted-foreground">
              {tx("Calls on record:")}{" "}
            </span>
            {built.calls.length}
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2" data-testid="lookup-speed">
        {speed(
          "Reached CRM → first call",
          reachedCrmAt ?? null,
          reachedCrmAt
            ? (reachedFallback
                ? "Form time (no CRM arrival time stored) "
                : "Reached CRM ") + fmtEt(reachedCrmAt)
            : "CRM arrival time not recorded",
          "speed-posted",
        )}
        {speed(
          "Claimed → first call",
          firstClaim?.at ?? null,
          firstClaim
            ? (firstClaim.outcome === "assigned" ? "Assigned " : "Claimed ") +
                fmtEt(firstClaim.at) +
                " by " +
                (salesName(firstClaim.sales_id) ?? "someone")
            : "No claim record for this lead",
          "speed-claimed",
        )}
      </div>
      {firstOut && (
        <p
          className="-mt-2 text-xs text-muted-foreground"
          data-testid="first-call-line"
        >
          {tx("First call:")} {fmtEt(firstOut.started_at)} {tx("by")}{" "}
          {extOwner(firstOut.extension) ?? tx("unknown rep")}
          {firstOut.extension ? " (ext " + firstOut.extension + ")" : ""}.
        </p>
      )}

      {!data!.claims.length && (
        <p
          className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900"
          data-testid="no-claim-history"
        >
          {tx(
            "No claim history is stored for this lead, so when it was claimed or assigned, and by whom, is not known.",
          )}
          {owner
            ? " It is currently assigned to " + owner + "."
            : tx(" It is currently unassigned.")}
        </p>
      )}

      <ol
        className="relative ms-3 border-s-2 border-slate-200"
        data-testid="lookup-timeline"
      >
        {events.map((e) => {
          const Icon =
            e.kind === "call" && e.inbound
              ? PhoneIncoming
              : e.title.startsWith("Returned")
                ? UserX
                : ICONS[e.kind];
          const dot =
            e.kind === "arrived"
              ? "bg-sky-600 text-white"
              : e.kind === "claim"
                ? e.tone === "bad"
                  ? "bg-red-500 text-white"
                  : "bg-violet-600 text-white"
                : e.kind === "call"
                  ? e.tone === "ok"
                    ? "bg-emerald-600 text-white"
                    : "bg-slate-500 text-white"
                  : e.kind === "meeting" || e.tone === "ok"
                    ? "bg-emerald-600 text-white"
                    : e.kind === "email"
                      ? "bg-amber-500 text-white"
                      : "bg-slate-400 text-white";
          return (
            <li
              key={e.key}
              className="relative mb-4 ms-6"
              data-testid="lookup-event"
              data-kind={e.kind}
            >
              <span
                className={
                  "absolute -start-[37px] flex size-6 items-center justify-center rounded-full " +
                  dot
                }
              >
                <Icon className="size-3.5" />
              </span>
              <div className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {fmtEt(e.at)}
                </span>
                {localOf(e.at) && <span> · {localOf(e.at)}</span>}
              </div>
              <div className="font-medium">{e.title}</div>
              {e.lines.filter(Boolean).map((l, i) => (
                <div
                  key={i}
                  className="whitespace-pre-line text-sm text-muted-foreground"
                >
                  {l}
                </div>
              ))}
              {e.play && (
                <div className="mt-1">
                  <PlayButton uniqueid={e.play} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

export const CallCheckLookup = () => {
  const [params, setParams] = useSearchParams();
  const initial = params.get("phone") ?? "";
  const [input, setInput] = useState(initial);
  const [searched, setSearched] = useState<string | null>(
    initial ? phoneKey(initial) : null,
  );
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => {
    const p = params.get("phone");
    if (p && phoneKey(p) !== searched) {
      setInput(p);
      setSearched(phoneKey(p));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const {
    data: matches,
    isPending,
    error,
  } = useQuery({
    queryKey: ["call_check_lookup", searched],
    enabled: !!searched,
    queryFn: () => findContacts(searched!),
    retry: false,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const k = phoneKey(input);
    setPicked(null);
    setSearched(k);
    const next = new URLSearchParams(params);
    if (k) next.set("phone", input.trim());
    else next.delete("phone");
    setParams(next, { replace: true });
  };

  const chosen =
    matches && matches.length === 1
      ? matches[0]
      : (matches?.find((m) => m.id === picked) ?? null);

  return (
    <div
      className="flex flex-col gap-3 rounded-lg border-2 border-dashed border-sky-300 p-4"
      data-testid="call-check-lookup"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">
          {tx("Look up a lead by phone number")}
        </h2>
        <span className="text-xs text-muted-foreground">
          {tx("Admins only")}
        </span>
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={submit}>
        <Input
          className="max-w-xs"
          placeholder="e.g. (331) 330-1396"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          inputMode="tel"
          aria-label={tx("Phone number")}
          data-testid="lookup-input"
        />
        <Button type="submit" data-testid="lookup-submit">
          <Search className="size-4" /> {tx("Show timeline")}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">
        {tx("Any format works: +1, dashes, spaces, dots or parentheses.")}
      </p>

      {searched && isPending && (
        <p className="text-sm text-muted-foreground">{tx("Searching…")}</p>
      )}
      {error && (
        <p className="text-sm text-red-700">
          {tx("Search failed:")} {(error as Error).message}
        </p>
      )}
      {searched && matches && matches.length === 0 && (
        <p
          className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          data-testid="lookup-none"
        >
          {tx("No lead in the CRM has the number")} {input.trim() || searched}
          {tx(". Check the digits and try again.")}
        </p>
      )}
      {matches && matches.length > 1 && (
        <div
          className="rounded-md border p-3 text-sm"
          data-testid="lookup-multiple"
        >
          <div className="mb-2 font-medium">
            {matches.length} {tx("leads share this number. Pick one:")}
          </div>
          <div className="flex flex-wrap gap-2">
            {matches.map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={picked === m.id ? "default" : "outline"}
                onClick={() => setPicked(m.id)}
              >
                {name(m) || "Lead #" + m.id} (#{m.id})
              </Button>
            ))}
          </div>
        </div>
      )}
      {chosen && <LeadTimeline contact={chosen} />}
    </div>
  );
};
