import { useState } from "react";
import { useNotify, useRefresh } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarCheck,
  PhoneForwarded,
  PhoneOff,
  ThumbsDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { getSupabaseClient } from "../providers/supabase/supabase";
import {
  OUTCOMES,
  validateOutcome,
  type OutcomeValue,
} from "./callReportsFlag";

const ICONS: Record<OutcomeValue, typeof CalendarCheck> = {
  booked: CalendarCheck,
  not_interested: ThumbsDown,
  call_back: PhoneForwarded,
  wrong_number: PhoneOff,
};
const HELP: Record<OutcomeValue, string> = {
  booked: "Moves the lead to Call booked",
  not_interested: "Moves the lead to Lost",
  call_back: "Optional time creates a call-back task",
  wrong_number: "Flags the number as bad",
};

export type OutcomeTarget = {
  contactId: number;
  contactName: string;
  callUniqueid?: string | null;
  calledAt?: string | null;
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** Required call outcome. `required` hides the close button and blocks Escape / outside clicks. */
export const CallOutcomeDialog = ({
  target,
  required,
  onDone,
  onLater,
}: {
  target: OutcomeTarget;
  required?: boolean;
  onDone: () => void;
  onLater?: () => void;
}) => {
  const [outcome, setOutcome] = useState<OutcomeValue | null>(null);
  const [meetingAt, setMeetingAt] = useState("");
  const [callbackAt, setCallbackAt] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const notify = useNotify();
  const refresh = useRefresh();
  const qc = useQueryClient();

  const save = async () => {
    const v = validateOutcome(outcome, meetingAt);
    if (v) return setErr(v);
    setBusy(true);
    setErr(null);
    const { error } = await getSupabaseClient().rpc("record_call_outcome", {
      p_contact_id: target.contactId,
      p_outcome: outcome,
      p_call_uniqueid: target.callUniqueid ?? null,
      p_meeting_at:
        outcome === "booked" ? new Date(meetingAt).toISOString() : null,
      p_callback_at:
        outcome === "call_back" && callbackAt
          ? new Date(callbackAt).toISOString()
          : null,
      p_note: note.trim() || null,
    });
    setBusy(false);
    if (error) return setErr(error.message);
    notify("Call outcome saved", { type: "success" });
    qc.invalidateQueries({ queryKey: ["my_pending_call_outcomes"] });
    qc.invalidateQueries({ queryKey: ["contact_call_timeline"] });
    refresh();
    onDone();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !required) onDone();
      }}
    >
      <DialogContent
        data-testid="call-outcome-dialog"
        className={required ? "[&>button:last-child]:hidden" : undefined}
        onEscapeKeyDown={(e) => required && e.preventDefault()}
        onPointerDownOutside={(e) => required && e.preventDefault()}
        onInteractOutside={(e) => required && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Call outcome: {target.contactName}</DialogTitle>
          <DialogDescription>
            {target.calledAt
              ? `Your answered call at ${fmt(target.calledAt)}. Pick what happened.`
              : "Pick what happened on the call."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {OUTCOMES.map((o) => {
            const Icon = ICONS[o.value];
            return (
              <button
                key={o.value}
                type="button"
                data-testid={`outcome-${o.value}`}
                onClick={() => {
                  setOutcome(o.value);
                  setErr(null);
                }}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-md border p-3 text-left text-sm transition-colors",
                  outcome === o.value
                    ? "border-primary bg-primary/10"
                    : "hover:bg-muted",
                )}
              >
                <span className="flex items-center gap-2 font-medium">
                  <Icon className="size-4" />
                  {o.label}
                </span>
                <span className="text-xs text-muted-foreground">
                  {HELP[o.value]}
                </span>
              </button>
            );
          })}
        </div>
        {outcome === "booked" && (
          <div className="space-y-1">
            <Label htmlFor="outcome-meeting">
              Meeting date and time (required)
            </Label>
            <Input
              id="outcome-meeting"
              type="datetime-local"
              value={meetingAt}
              onChange={(e) => setMeetingAt(e.target.value)}
            />
          </div>
        )}
        {outcome === "call_back" && (
          <div className="space-y-1">
            <Label htmlFor="outcome-callback">
              Call back at (optional, creates a task)
            </Label>
            <Input
              id="outcome-callback"
              type="datetime-local"
              value={callbackAt}
              onChange={(e) => setCallbackAt(e.target.value)}
            />
          </div>
        )}
        <Textarea
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
        />
        {err && <p className="text-sm text-destructive">{err}</p>}
        <DialogFooter>
          {onLater && (
            <Button variant="ghost" onClick={onLater} disabled={busy}>
              Later
            </Button>
          )}
          <Button onClick={save} disabled={busy || !outcome}>
            {busy ? "Saving…" : "Save outcome"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
