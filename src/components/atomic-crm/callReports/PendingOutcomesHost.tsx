import { useEffect, useState } from "react";
import { useGetIdentity } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { CallOutcomeDialog, type OutcomeTarget } from "./CallOutcomeDialog";
import { useCallReports } from "./useCallReports";
import { loadPendingCall } from "../leadFixes/callGuardStore";

/** Fired by the call-result box after "Reached", and by the lead page's "Log call outcome" button. */
export const OUTCOME_REQUEST_EVENT = "esy:call-outcome-request";
export const requestCallOutcome = (t: OutcomeTarget) =>
  window.dispatchEvent(new CustomEvent(OUTCOME_REQUEST_EVENT, { detail: t }));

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
  const [manual, setManual] = useState<OutcomeTarget | null>(null);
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
      return (data ?? []) as Pending[];
    },
  });

  useEffect(() => {
    if (!on) return;
    const h = (e: Event) => setManual((e as CustomEvent<OutcomeTarget>).detail);
    window.addEventListener(OUTCOME_REQUEST_EVENT, h);
    return () => window.removeEventListener(OUTCOME_REQUEST_EVENT, h);
  }, [on]);

  if (!on) return null;

  if (manual)
    return <CallOutcomeDialog target={manual} onDone={() => setManual(null)} />;

  const first = pending?.[0];
  // Never stack on top of the required call-result box from the 2 Dec work.
  if (!first || loadPendingCall()) return null;
  const target: OutcomeTarget = {
    contactId: first.contact_id,
    contactName: first.contact_name || "this lead",
    callUniqueid: first.call_uniqueid,
    calledAt: first.called_at,
  };

  if (snoozed !== first.call_uniqueid)
    return (
      <CallOutcomeDialog
        key={first.call_uniqueid}
        target={target}
        required
        onDone={() => setSnoozed(null)}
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
        Pick an outcome for your call with <strong>{target.contactName}</strong>
        {pending && pending.length > 1 ? ` (+${pending.length - 1} more)` : ""}
      </span>
      <Button size="sm" onClick={() => setSnoozed(null)}>
        Pick now
      </Button>
    </div>
  );
};

/** Lead page button for reps and admins (only when switched on). */
export const LogOutcomeButton = ({
  contactId,
  contactName,
}: {
  contactId: number;
  contactName: string;
}) => {
  const { on } = useCallReports();
  if (!on) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      data-testid="log-outcome-button"
      onClick={() => requestCallOutcome({ contactId, contactName })}
    >
      <ClipboardCheck className="size-4 mr-1" /> Log call outcome
    </Button>
  );
};
