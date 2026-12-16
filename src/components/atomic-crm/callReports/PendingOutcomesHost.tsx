import { useState } from "react";
import { useGetIdentity } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { LogCallDialog } from "../leadFixes/LogCallDialog";
import { useCallReports } from "./useCallReports";
import { loadPendingCall } from "../leadFixes/callGuardStore";

import { tx } from "@/components/atomic-crm/i18n/tx";

type Pending = {
  call_uniqueid: string;
  contact_id: number;
  contact_name: string;
  called_at: string;
};

/**
 * Mounted once in the layout. Does nothing while call reports are switched off.
 * When on: every answered PBX call from this person's extension with no outcome yet opens the
 * outcome box (oldest first). "Later" shrinks it to a banner that stays until it is filled in.
 * Reps only learn "you have a call to X with no outcome": no call log, no recordings.
 */
export const PendingOutcomesHost = () => {
  const { on } = useCallReports();
  const { identity } = useGetIdentity();
  const [snoozed, setSnoozed] = useState<string | null>(null);

  const { data: pending } = useQuery({
    queryKey: ["my_pending_call_outcomes", identity?.id],
    enabled: on && identity?.id != null,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().rpc(
        "my_pending_call_outcomes",
      );
      if (error) return [] as Pending[];
      const list = (data ?? []) as Pending[];
      if (!list.length || identity?.id == null) return list;
      // "Next steps agreed" is saved as a call result only (no outcome row), so the database list
      // still shows that call. Hide the calls the rep already answered that way (same 3 h window
      // the database uses for Voicemail / No answer / Invalid).
      const HOUR = 3_600_000;
      const earliest = Math.min(
        ...list.map((p) => new Date(p.called_at).getTime()),
      );
      const { data: done } = await getSupabaseClient()
        .from("call_results")
        .select("contact_id, called_at")
        .eq("sales_id", identity.id)
        .eq("result", "next_steps_confirmed")
        .gte("called_at", new Date(earliest - 3 * HOUR).toISOString());
      return list.filter(
        (p) =>
          !(done ?? []).some(
            (d) =>
              Number(d.contact_id) === Number(p.contact_id) &&
              Math.abs(
                new Date(d.called_at).getTime() -
                  new Date(p.called_at).getTime(),
              ) <=
                3 * HOUR,
          ),
      );
    },
  });

  if (!on) return null;

  const first = pending?.[0];
  // Never stack on top of the required call-result box from the 2 Dec work.
  if (!first || loadPendingCall()) return null;
  const target = {
    contactId: first.contact_id,
    contactName: first.contact_name || "this lead",
    calledAt: first.called_at,
    source: "pbx" as const,
    callUniqueid: first.call_uniqueid,
  };

  if (snoozed !== first.call_uniqueid)
    return (
      <LogCallDialog
        key={first.call_uniqueid}
        target={target}
        required
        onSaved={() => setSnoozed(null)}
        onLater={() => setSnoozed(first.call_uniqueid)}
      />
    );

  return (
    <div
      data-testid="pending-outcome-banner"
      className="fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-full border bg-amber-50 dark:bg-amber-950 px-4 py-2 shadow-lg text-sm"
    >
      <ClipboardCheck className="size-4 text-amber-700" />
      <span>
        {tx("Pick an outcome for your call with")}{" "}
        <strong>{target.contactName}</strong>
        {pending && pending.length > 1
          ? tx(" (+%{0} more)", { "0": pending.length - 1 })
          : ""}
      </span>
      <Button size="sm" onClick={() => setSnoozed(null)}>
        {tx("Pick now")}
      </Button>
    </div>
  );
};
