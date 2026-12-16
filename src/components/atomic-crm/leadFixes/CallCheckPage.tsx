import { useState } from "react";
import { Link } from "react-router";
import { useGetIdentity, useGetList, useGetOne } from "ra-core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MobileContent } from "../layout/MobileContent";
import MobileHeader from "../layout/MobileHeader";
import { CallCheckLookup } from "./CallCheckLookup";

import { tx, formatDateTime } from "@/components/atomic-crm/i18n/tx";

type CheckRow = {
  id: number;
  kind: "result_no_call" | "note_no_call" | "call_no_result";
  sales_id: number;
  sales_name: string;
  contact_id: number;
  contact_name: string;
  phone: string | null;
  at: string;
  detail: string;
};

const KINDS: Record<CheckRow["kind"], { label: string; help: string }> = {
  call_no_result: {
    label: tx("Call, no result"),
    help: tx(
      "The phone log shows a call from this rep's extension to the lead, but no call result was logged.",
    ),
  },
  result_no_call: {
    label: tx("Result, no call"),
    help: tx(
      "A call result was logged, but the phone log has no call from this rep's extension to that number within 3 hours.",
    ),
  },
  note_no_call: {
    label: tx("Call note, no call"),
    help: tx(
      "A note that reads like a call (no answer, voicemail, ...) with no call from this rep's extension to the lead within 3 hours.",
    ),
  },
};

const fmt = (iso?: string | null) =>
  iso
    ? formatDateTime(new Date(iso), {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : "never";

type ClaimRow = {
  id: number;
  contact_id: number;
  contact_name: string;
  owner_name: string;
  actor_name: string;
  outcome: "claimed" | "assigned" | "lost_race" | "expired" | "block_cleared";
  lead_age_seconds: number | null;
  at: string;
};

const age = (s: number | null) =>
  s == null
    ? ""
    : s < 3600
      ? tx("%{0} min", { "0": Math.max(1, Math.round(s / 60)) })
      : s < 172800
        ? `${Math.round(s / 3600)} h`
        : `${Math.round(s / 86400)} d`;

/** Who claimed which unassigned lead, when, and how fast (plus lost races). */
const LeadClaims = () => {
  const { data: claims } = useGetList<ClaimRow>("lead_claims_app", {
    pagination: { page: 1, perPage: 50 },
    sort: { field: "at", order: "DESC" },
  });
  const { total: waiting } = useGetList("contacts", {
    pagination: { page: 1, perPage: 1 },
    sort: { field: "id", order: "ASC" },
    filter: { "sales_id@is": null },
  });
  return (
    <div className="flex flex-col gap-2" data-testid="lead-claims">
      <h2 className="text-lg font-semibold">{tx("Lead claims")}</h2>
      <p className="text-sm text-muted-foreground">
        {tx(
          'New leads land unassigned; the first rep to press "Assign to me" gets them.',
        )}{" "}
        <strong data-testid="unassigned-waiting">{waiting ?? 0}</strong>{" "}
        {tx("unassigned lead")}
        {waiting === 1 ? "" : "s"} {tx("waiting now.")}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{tx("When")}</TableHead>
            <TableHead>{tx("Lead")}</TableHead>
            <TableHead>{tx("What happened")}</TableHead>
            <TableHead>{tx("After the lead arrived")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {claims && claims.length ? (
            claims.map((c) => (
              <TableRow
                key={c.id}
                data-testid="claim-row"
                data-outcome={c.outcome}
              >
                <TableCell className="whitespace-nowrap">{fmt(c.at)}</TableCell>
                <TableCell>
                  <Link
                    className="underline"
                    to={`/contacts/${c.contact_id}/show`}
                  >
                    {c.contact_name || `#${c.contact_id}`}
                  </Link>
                </TableCell>
                <TableCell>
                  {c.outcome === "claimed" && (
                    <Badge>
                      {tx("Claimed by")} {c.owner_name}
                    </Badge>
                  )}
                  {c.outcome === "assigned" && (
                    <Badge variant="secondary">
                      {c.actor_name || tx("Someone")} {tx("assigned to")}{" "}
                      {c.owner_name}
                    </Badge>
                  )}
                  {c.outcome === "lost_race" && (
                    <Badge variant="destructive">
                      {c.actor_name} {tx("too late:")} {c.owner_name}{" "}
                      {tx("already had it")}
                    </Badge>
                  )}
                  {c.outcome === "block_cleared" && (
                    <Badge variant="secondary">
                      {c.actor_name || tx("An admin")} {tx("assigned to")}{" "}
                      {c.owner_name}
                      {tx(": block cleared,")} {c.owner_name}{" "}
                      {tx("can claim this lead again")}
                    </Badge>
                  )}
                  {c.outcome === "expired" && (
                    <Badge variant="destructive">
                      {tx("Returned to Unassigned:")} {c.owner_name}{" "}
                      {tx("did not log a contact attempt in time")}
                    </Badge>
                  )}
                </TableCell>
                <TableCell>
                  {c.outcome === "lost_race" ? "" : age(c.lead_age_seconds)}
                </TableCell>
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={4} className="text-muted-foreground">
                {tx("No claims yet.")}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
};

const CallCheckContent = () => {
  const { identity } = useGetIdentity();
  const [kind, setKind] = useState<CheckRow["kind"] | null>(null);
  const { data: rows, isPending } = useGetList<CheckRow>("call_check", {
    pagination: { page: 1, perPage: 500 },
    sort: { field: "at", order: "DESC" },
    filter: kind ? { kind } : {},
  });
  const { data: all } = useGetList<CheckRow>("call_check", {
    pagination: { page: 1, perPage: 1000 },
    sort: { field: "at", order: "DESC" },
  });
  const { data: sync } = useGetOne("pbx_sync_state", { id: 1 });

  const byRep = new Map<string, Record<string, number>>();
  (all ?? []).forEach((r) => {
    const k = r.sales_name || "Unknown";
    const m = byRep.get(k) ?? {
      call_no_result: 0,
      result_no_call: 0,
      note_no_call: 0,
    };
    m[r.kind] = (m[r.kind] ?? 0) + 1;
    byRep.set(k, m);
  });

  return (
    <div className="flex flex-col gap-4" data-testid="call-check-page">
      {/* Phone-number lookup timeline, admins only (call data is admin-only). */}
      {identity?.administrator && <CallCheckLookup />}
      <p className="text-sm text-muted-foreground">
        {tx(
          "Call results and call notes checked against the phone system's call log (by extension, number and a 3-hour window). Phone log checked up to",
        )}{" "}
        <strong>{fmt(sync?.covered_until)}</strong>
        {tx(
          "; newer items are checked on the next sync. Results required since",
        )}{" "}
        {fmt(sync?.results_required_since)}.
        {identity && !identity.administrator
          ? tx(" You see your own items only.")
          : ""}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={kind === null ? "default" : "outline"}
          onClick={() => setKind(null)}
        >
          {tx("All (")}
          {all?.length ?? 0})
        </Button>
        {(Object.keys(KINDS) as CheckRow["kind"][]).map((k) => (
          <Button
            key={k}
            size="sm"
            variant={kind === k ? "default" : "outline"}
            onClick={() => setKind(k)}
            title={KINDS[k].help}
          >
            {tx(KINDS[k].label)} (
            {(all ?? []).filter((r) => r.kind === k).length})
          </Button>
        ))}
      </div>

      {byRep.size > 0 && (
        <div
          className="flex flex-wrap gap-3 text-sm"
          data-testid="call-check-summary"
        >
          {[...byRep.entries()].map(([rep, m]) => (
            <div key={rep} className="rounded-md border px-3 py-2">
              <div className="font-medium">{rep}</div>
              <div className="text-xs text-muted-foreground">
                {m.call_no_result} {tx("call, no result ·")} {m.result_no_call}{" "}
                {tx("result, no call ·")} {m.note_no_call} {tx("note, no call")}
              </div>
            </div>
          ))}
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{tx("When")}</TableHead>
            <TableHead>{tx("Rep")}</TableHead>
            <TableHead>{tx("Lead")}</TableHead>
            <TableHead>{tx("Number")}</TableHead>
            <TableHead>{tx("Problem")}</TableHead>
            <TableHead>{tx("Detail")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isPending ? (
            <TableRow>
              <TableCell colSpan={6}>{tx("Loading…")}</TableCell>
            </TableRow>
          ) : rows && rows.length ? (
            rows.map((r) => (
              <TableRow
                key={`${r.kind}-${r.id}`}
                data-testid="call-check-row"
                data-kind={r.kind}
              >
                <TableCell className="whitespace-nowrap">{fmt(r.at)}</TableCell>
                <TableCell>{r.sales_name}</TableCell>
                <TableCell>
                  <Link
                    className="underline"
                    to={`/contacts/${r.contact_id}/show`}
                  >
                    {r.contact_name || `#${r.contact_id}`}
                  </Link>
                </TableCell>
                <TableCell className="whitespace-nowrap">{r.phone}</TableCell>
                <TableCell>
                  <Badge
                    variant={
                      r.kind === "call_no_result" ? "destructive" : "secondary"
                    }
                    title={KINDS[r.kind].help}
                  >
                    {tx(KINDS[r.kind].label)}
                  </Badge>
                </TableCell>
                <TableCell className="max-w-96 whitespace-normal text-xs">
                  {r.detail}
                </TableCell>
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={6} className="text-muted-foreground">
                {tx(
                  "Nothing to check. Every call has a result and every result has a call.",
                )}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <LeadClaims />
    </div>
  );
};

export const CallCheckPage = () => (
  <div className="flex flex-col gap-4 pb-8">
    <h1 className="text-2xl font-semibold">{tx("Call check")}</h1>
    <CallCheckContent />
  </div>
);
CallCheckPage.path = "/call-check";

export const MobileCallCheckPage = () => (
  <>
    <MobileHeader>
      <h1 className="text-xl font-semibold">{tx("Call check")}</h1>
    </MobileHeader>
    <MobileContent>
      <CallCheckContent />
    </MobileContent>
  </>
);
