import { useState } from "react";
import { useRecordContext } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { PhoneIncoming, PhoneOutgoing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { PlayButton } from "../callReports/CallHistoryTab";
import type { Contact } from "../types";
import {
  callHistoryErrorText,
  directionLabel,
  fmtIsraelTime,
  fmtTalk,
  resultTone,
  type PbxCallRow,
} from "./callHistoryFormat";

import { tx } from "@/components/atomic-crm/i18n/tx";

const SHOW_FIRST = 5;

/** Lead page, right-hand column: every call from the phone system for this lead, newest first. */
export const ContactCallHistoryPanel = () => {
  const record = useRecordContext<Contact>();
  const contactId = record?.id != null ? Number(record.id) : null;
  const [all, setAll] = useState(false);

  const { data, isPending, error } = useQuery({
    queryKey: ["contact_pbx_calls", contactId],
    enabled: contactId != null,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().rpc(
        "contact_pbx_calls",
        { p_contact_id: contactId },
      );
      if (error) throw error;
      return (data ?? []) as PbxCallRow[];
    },
    staleTime: 30_000,
    retry: false,
  });

  if (contactId == null) return null;
  if (isPending)
    return (
      <p className="text-sm text-muted-foreground">{tx("Loading calls…")}</p>
    );
  if (error)
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="call-panel-error"
      >
        {callHistoryErrorText((error as Error).message)}
      </p>
    );
  if (!data?.length)
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="call-panel-empty"
      >
        {tx("No calls yet")}
      </p>
    );

  const shown = all ? data : data.slice(0, SHOW_FIRST);
  return (
    <div data-testid="call-panel" className="space-y-3">
      <div className="text-xs text-muted-foreground">
        {data.length === 1
          ? tx("1 call")
          : tx("%{0} calls", { "0": data.length })}{" "}
        {tx("· times are Israel time")}
      </div>
      <ol className="space-y-3">
        {shown.map((c) => {
          const Icon =
            c.direction === "inbound" ? PhoneIncoming : PhoneOutgoing;
          return (
            <li
              key={c.call_uniqueid}
              className="rounded-md border p-2"
              data-testid="call-panel-row"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium">
                  <Icon className="size-3.5 text-muted-foreground" />
                  {fmtIsraelTime(c.started_at)}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${resultTone(c.result)}`}
                >
                  {c.result}
                </span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {c.who} · {directionLabel(c.direction)} ·{" "}
                {fmtTalk(c.talk_seconds)}
              </div>
              {c.can_play && (
                <div className="mt-1.5">
                  <PlayButton uniqueid={c.call_uniqueid} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {data.length > SHOW_FIRST && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => setAll((v) => !v)}
        >
          {all
            ? tx("Show fewer")
            : tx("Show all %{0} calls", { "0": data.length })}
        </Button>
      )}
    </div>
  );
};
