import { useEffect } from "react";
import {
  useGetIdentity,
  useGetList,
  useGetMany,
  useNotify,
  useRecordContext,
  useRefresh,
  useUpdate,
  useUpdateMany,
} from "ra-core";
import { AlertTriangle, PhoneCall } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

import type { Contact } from "../types";
import {
  getPrimaryPhoneNumber,
  formatPhoneToE164,
} from "../misc/formatPhoneToE164";
import { LeadLocalTime } from "./LeadLocalTime";
import { ClaimLeadButton } from "./ClaimLeadButton";
import { CallWithinBadge } from "./CallWithinBadge";
import { useClaimBlocks } from "./useClaimBlocks";
import { callResultLabel, savePendingCall } from "./callGuardStore";

type CallResult = {
  id: number;
  contact_id: number;
  sales_id: number;
  phone: string | null;
  result: string;
  note: string | null;
  called_at: string;
  source: string;
  /** Next steps agreed: the agreed next-step date and time. */
  next_step_at?: string | null;
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

const resultVariant = (r: string) =>
  r === "reached" || r === "next_steps_confirmed"
    ? "default"
    : r === "invalid"
      ? "destructive"
      : "secondary";

/** Contact page: lead's local time, invalid-number flag, the single "Log call" button and recent results. */
export const ContactCallPanel = () => {
  const record = useRecordContext<Contact>();
  const { identity } = useGetIdentity();
  const notify = useNotify();
  const refresh = useRefresh();
  const [update, { isPending: clearing }] = useUpdate();
  const [updateMany] = useUpdateMany();

  const { data: results } = useGetList<CallResult>(
    "call_results",
    {
      pagination: { page: 1, perPage: 5 },
      sort: { field: "called_at", order: "DESC" },
      filter: { contact_id: record?.id },
    },
    { enabled: !!record?.id },
  );
  const { data: reps } = useGetMany("sales", {
    ids: Array.from(new Set((results ?? []).map((r) => r.sales_id))),
  });

  // Latest claim / assignment of this lead (who, when).
  const { data: claims } = useGetList(
    "lead_claims_app",
    {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "at", order: "DESC" },
      filter: { contact_id: record?.id, "outcome@in": "(claimed,assigned)" },
    },
    { enabled: !!record?.id },
  );

  // Opening the lead clears its "new lead" / "assigned" notices for this rep.
  // "Unassigned" notices stay until somebody claims the lead (the database closes them).
  const blocked = useClaimBlocks();
  const { data: unread } = useGetList(
    "lead_notifications",
    {
      pagination: { page: 1, perPage: 20 },
      filter: {
        contact_id: record?.id,
        "read_at@is": null,
        "kind@neq": "unassigned",
      },
    },
    { enabled: !!record?.id && !!identity },
  );
  useEffect(() => {
    if (unread && unread.length) {
      updateMany("lead_notifications", {
        ids: unread.map((n) => n.id),
        data: { read_at: new Date().toISOString() },
      });
    }
  }, [unread, updateMany]);

  if (!record) return null;
  const phone = getPrimaryPhoneNumber(record.phone_jsonb);
  const e164 =
    formatPhoneToE164((phone ?? "").replace(/^\s*p:/i, ""))?.e164 ?? phone;
  const name =
    `${record.first_name ?? ""} ${record.last_name && record.last_name !== "-" ? record.last_name : ""}`.trim();
  const repName = (id: number) => {
    const s = reps?.find((r) => r?.id === id);
    return s ? `${s.first_name} ${s.last_name ?? ""}`.trim() : "…";
  };

  return (
    <div
      className="flex flex-col gap-2 text-sm"
      data-testid="contact-call-panel"
    >
      {record.sales_id == null && (
        <div
          className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          data-testid="unassigned-panel"
        >
          <div className="font-medium">Unassigned lead: nobody owns it yet</div>
          <div className="text-xs">
            The first rep to press the button gets the lead.
          </div>
          {blocked.has(Number(record.id)) ? (
            <div className="text-xs font-medium" data-testid="claim-blocked">
              You already had this lead and cannot claim it again. An admin can
              still assign it to you.
            </div>
          ) : (
            <ClaimLeadButton
              contactId={record.id}
              contactName={name || "this lead"}
            />
          )}
        </div>
      )}
      {record.sales_id != null &&
        !record.phone_invalid &&
        record.call_deadline_at && (
          <CallWithinBadge
            deadline={record.call_deadline_at}
            timezone={record.call_window_tz}
          />
        )}
      {record.sales_id != null && claims && claims.length > 0 && (
        <div
          className="text-xs text-muted-foreground"
          data-testid="claim-history"
        >
          {claims[0].outcome === "claimed"
            ? `Claimed by ${claims[0].owner_name}`
            : `Assigned to ${claims[0].owner_name} by ${claims[0].actor_name || "an admin"}`}
          {" · "}
          {fmt(claims[0].at)}
          {claims[0].lead_age_seconds != null
            ? ` · ${Math.max(1, Math.round(claims[0].lead_age_seconds / 60))} min after the lead arrived`
            : ""}
        </div>
      )}
      {phone ? (
        <LeadLocalTime phone={phone} />
      ) : (
        <span className="text-muted-foreground">No phone number</span>
      )}

      {record.phone_invalid && (
        <div
          className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 p-2 text-red-800 dark:bg-red-950 dark:text-red-200"
          data-testid="phone-invalid-banner"
        >
          <AlertTriangle className="size-4 mt-0.5 shrink-0" />
          <div className="flex-1">
            <div className="font-medium">
              Number flagged invalid: left out of the call list
            </div>
            <div className="text-xs">
              {record.phone_invalid_reason}
              {record.phone_invalid_at
                ? ` · ${fmt(record.phone_invalid_at)}`
                : ""}
              . Editing the number clears it.
            </div>
            {identity?.administrator && (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 text-red-800 dark:text-red-200"
                disabled={clearing}
                onClick={() =>
                  update(
                    "contacts",
                    {
                      id: record.id,
                      data: {
                        phone_invalid: false,
                        phone_invalid_reason: null,
                        phone_invalid_at: null,
                      },
                      previousData: record,
                    },
                    {
                      onSuccess: () => {
                        notify("Invalid flag cleared");
                        refresh();
                      },
                    },
                  )
                }
              >
                Clear flag (admin)
              </Button>
            )}
          </div>
        </div>
      )}

      <Button
        variant="outline"
        size="sm"
        className="w-full"
        data-testid="log-call"
        onClick={() =>
          // ONE button: opens the two-step Log call form (what happened, then how it ended).
          // On a lead without a phone number it still opens, for manual logging.
          savePendingCall({
            contactId: record.id,
            contactName: name || "this lead",
            phone: phone ? (e164 ?? phone) : "",
            calledAt: new Date().toISOString(),
            source: "manual",
          })
        }
      >
        <PhoneCall className="size-4" />
        Log call
      </Button>

      {results && results.length > 0 && (
        <ul className="flex flex-col gap-1" data-testid="call-results-list">
          {results.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2">
              <Badge variant={resultVariant(r.result)}>
                {callResultLabel(r.result)}
              </Badge>
              <span className="text-muted-foreground text-xs">
                {fmt(r.called_at)} · {repName(r.sales_id)}
                {r.note ? ` · ${r.note}` : ""}
                {r.next_step_at ? ` · Next step: ${fmt(r.next_step_at)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
