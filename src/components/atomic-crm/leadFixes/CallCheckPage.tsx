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
    label: "Call, no result",
    help: "The phone log shows a call from this rep's extension to the lead, but no call result was logged.",
  },
  result_no_call: {
    label: "Result, no call",
    help: "A call result was logged, but the phone log has no call from this rep's extension to that number within 3 hours.",
  },
  note_no_call: {
    label: "Call note, no call",
    help: "A note that reads like a call (no answer, voicemail, ...) with no call from this rep's extension to the lead within 3 hours.",
  },
};

const fmt = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : "never";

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
      <p className="text-sm text-muted-foreground">
        Call results and call notes checked against the phone system's call log
        (by extension, number and a 3-hour window). Phone log checked up to{" "}
        <strong>{fmt(sync?.covered_until)}</strong>; newer items are checked on
        the next sync. Results required since{" "}
        {fmt(sync?.results_required_since)}.
        {identity && !identity.administrator
          ? " You see your own items only."
          : ""}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={kind === null ? "default" : "outline"}
          onClick={() => setKind(null)}
        >
          All ({all?.length ?? 0})
        </Button>
        {(Object.keys(KINDS) as CheckRow["kind"][]).map((k) => (
          <Button
            key={k}
            size="sm"
            variant={kind === k ? "default" : "outline"}
            onClick={() => setKind(k)}
            title={KINDS[k].help}
          >
            {KINDS[k].label} ({(all ?? []).filter((r) => r.kind === k).length})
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
                {m.call_no_result} call, no result · {m.result_no_call} result,
                no call · {m.note_no_call} note, no call
              </div>
            </div>
          ))}
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            <TableHead>Rep</TableHead>
            <TableHead>Lead</TableHead>
            <TableHead>Number</TableHead>
            <TableHead>Problem</TableHead>
            <TableHead>Detail</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isPending ? (
            <TableRow>
              <TableCell colSpan={6}>Loading…</TableCell>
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
                    {KINDS[r.kind].label}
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
                Nothing to check. Every call has a result and every result has a
                call.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
};

export const CallCheckPage = () => (
  <div className="flex flex-col gap-4 pb-8">
    <h1 className="text-2xl font-semibold">Call check</h1>
    <CallCheckContent />
  </div>
);
CallCheckPage.path = "/call-check";

export const MobileCallCheckPage = () => (
  <>
    <MobileHeader>
      <h1 className="text-xl font-semibold">Call check</h1>
    </MobileHeader>
    <MobileContent>
      <CallCheckContent />
    </MobileContent>
  </>
);
