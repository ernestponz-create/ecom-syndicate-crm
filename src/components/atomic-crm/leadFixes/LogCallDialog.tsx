import { useState } from "react";
import { useGetIdentity, useNotify, useRefresh } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CalendarCheck,
  Handshake,
  PhoneCall,
  PhoneForwarded,
  PhoneMissed,
  PhoneOff,
  ThumbsDown,
  Voicemail,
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
import { timezoneForPhone } from "./phoneTimezone";
import {
  useCallReportSettings,
  useCallReports,
} from "../callReports/useCallReports";
import {
  STEP1_OPTIONS,
  STEP2_OPTIONS,
  defaultNextStepAt,
  nextStepInLeadTime,
  noteWithSkippedOutcome,
  reuseExistingResult,
  step2Plan,
  validateStep2,
  type ExistingResult,
  type Step1Value,
  type Step2Value,
} from "./logCall";

import { tx, dateLocale } from "@/components/atomic-crm/i18n/tx";

const ICONS1: Record<Step1Value, typeof PhoneCall> = {
  no_answer: PhoneMissed,
  voicemail: Voicemail,
  invalid: PhoneOff,
  reached: PhoneCall,
};
const ICONS2: Record<Step2Value, typeof PhoneCall> = {
  booked: CalendarCheck,
  call_back: PhoneForwarded,
  next_steps: Handshake,
  not_interested: ThumbsDown,
};

export type LogCallTarget = {
  contactId: number;
  contactName: string;
  /** The number dialled (may be empty: manual logging on a lead without a phone). */
  phone?: string | null;
  /** When the call happened (click time, manual-log time, or the PBX call's start). */
  calledAt: string;
  /** Where the form came from. "pbx" = the pending-outcomes list (an answered call with no outcome). */
  source: "click" | "manual" | "pbx";
  /** PBX call id when the form is for a specific earlier call. */
  callUniqueid?: string | null;
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale(), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const HOUR = 3_600_000;

/**
 * The one "Log call" form. Step 1 "What happened?", step 2 "How did it end?" (only after Reached).
 * Required (cannot be closed without saving) unless the caller allows it. For an earlier PBX call
 * (the pending-outcomes list) it opens on step 2 directly.
 */
export const LogCallDialog = ({
  target,
  required = true,
  onSaved,
  onNotPlaced,
  onLater,
}: {
  target: LogCallTarget;
  required?: boolean;
  /** Everything was saved. */
  onSaved: () => void;
  /** "I didn't place this call" was confirmed. Not shown when absent. */
  onNotPlaced?: () => void;
  /** "Later" on the pending-outcomes list. Not shown when absent. */
  onLater?: () => void;
}) => {
  const pbx = target.source === "pbx";
  const [step, setStep] = useState<1 | 2>(pbx ? 2 : 1);
  const [choice, setChoice] = useState<Step2Value | null>(null);
  const [meetingAt, setMeetingAt] = useState("");
  const [callbackAt, setCallbackAt] = useState("");
  // Next steps agreed: required date and time. Prefilled with tomorrow 10:00 in the user's local time.
  const [nextStepAt, setNextStepAt] = useState(() => defaultNextStepAt());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Step 2 writes two things. If the second one fails, the first is kept so a retry never logs the call twice.
  const [resultDone, setResultDone] = useState(false);
  const { identity } = useGetIdentity();
  const { on: outcomesOn } = useCallReports();
  const { isPending: settingsLoading } = useCallReportSettings();
  const notify = useNotify();
  const refresh = useRefresh();
  const qc = useQueryClient();
  const leadNextStep =
    choice === "next_steps"
      ? nextStepInLeadTime(nextStepAt, timezoneForPhone(target.phone))
      : null;

  const finish = (msg: string) => {
    notify(msg, { type: "success" });
    qc.invalidateQueries({ queryKey: ["my_pending_call_outcomes"] });
    qc.invalidateQueries({ queryKey: ["contact_call_timeline"] });
    qc.invalidateQueries({ queryKey: ["next_touch"] });
    refresh();
    onSaved();
  };

  /** The agreed next-step time, only for Next steps agreed. Stored on the call_results row (next_step_at). */
  const nextStepIso = (result: string) =>
    result === "next_steps_confirmed" && nextStepAt
      ? new Date(nextStepAt).toISOString()
      : null;

  const insertResult = async (result: string, noteText: string) => {
    const nextStep = nextStepIso(result);
    const { error } = await getSupabaseClient()
      .from("call_results")
      .insert({
        contact_id: target.contactId,
        phone: target.phone || null,
        result,
        note: noteText.trim() || null,
        called_at: target.calledAt,
        source: target.source === "click" ? "click" : "manual",
        ...(nextStep ? { next_step_at: nextStep } : {}),
      });
    return error;
  };

  /** Step 1: every answer except Reached is saved right away. */
  const pickStep1 = async (value: Step1Value) => {
    setErr(null);
    if (value === "reached") return setStep(2);
    setBusy(true);
    const error = await insertResult(value, note);
    setBusy(false);
    if (error)
      return setErr(
        tx("Could not save the call result: %{0}", { "0": error.message }),
      );
    finish(
      value === "invalid"
        ? tx(
            "Call result saved. The number is flagged invalid and left out of the call list.",
          )
        : tx("Call result saved"),
    );
  };

  /** Step 2: the call_results row, then the outcome. */
  const saveStep2 = async () => {
    const v = validateStep2(choice, meetingAt, nextStepAt);
    if (v || !choice) return setErr(v);
    const plan = step2Plan(choice, outcomesOn);
    setBusy(true);
    setErr(null);
    try {
      if (!resultDone) {
        const noteText = plan.outcomeSkipped
          ? noteWithSkippedOutcome(choice, meetingAt, note)
          : note;
        let action: ReturnType<typeof reuseExistingResult> = {
          action: "insert",
        };
        let rows: unknown[] | null = null;
        if (pbx && identity?.id != null) {
          // The rep may already have logged "Reached" for this very call: reuse it, never add a second attempt.
          const from = new Date(new Date(target.calledAt).getTime() - 3 * HOUR);
          const to = new Date(new Date(target.calledAt).getTime() + 3 * HOUR);
          const { data } = await getSupabaseClient()
            .from("call_results")
            .select("id, result, next_step_at")
            .eq("contact_id", target.contactId)
            .eq("sales_id", identity.id)
            .in("result", ["reached", "next_steps_confirmed"])
            .gte("called_at", from.toISOString())
            .lte("called_at", to.toISOString());
          rows = data ?? [];
          action = reuseExistingResult(
            (rows ?? []) as ExistingResult[],
            plan.result,
          );
        }
        if (action.action === "skip") {
          // The same call was already answered with Next steps agreed but without a time: add the time now.
          const nextStep = nextStepIso(plan.result);
          const row = (
            (rows ?? []) as (ExistingResult & {
              next_step_at: string | null;
            })[]
          ).find((e) => e.result === "next_steps_confirmed" && !e.next_step_at);
          if (nextStep && row) {
            const { error } = await getSupabaseClient()
              .from("call_results")
              .update({ next_step_at: nextStep })
              .eq("id", row.id);
            if (error)
              throw new Error(
                tx("Could not save the next step time: %{0}", {
                  0: error.message,
                }),
              );
          }
        } else if (action.action === "insert") {
          const error = await insertResult(plan.result, noteText);
          if (error)
            throw new Error(`Could not save the call result: ${error.message}`);
        } else if (action.action === "update") {
          const { error } = await getSupabaseClient()
            .from("call_results")
            .update({
              result: plan.result,
              ...(nextStepIso(plan.result)
                ? { next_step_at: nextStepIso(plan.result) }
                : {}),
            })
            .eq("id", action.id);
          if (error)
            throw new Error(`Could not save the call result: ${error.message}`);
        }
        setResultDone(true);
      }
      if (plan.outcome) {
        const { error } = await getSupabaseClient().rpc("record_call_outcome", {
          p_contact_id: target.contactId,
          p_outcome: plan.outcome,
          p_call_uniqueid: target.callUniqueid ?? null,
          p_meeting_at:
            plan.outcome === "booked"
              ? new Date(meetingAt).toISOString()
              : null,
          p_callback_at:
            plan.outcome === "call_back" && callbackAt
              ? new Date(callbackAt).toISOString()
              : null,
          p_note: note.trim() || null,
        });
        if (error)
          throw new Error(
            `The call result is saved, but the outcome was not: ${error.message}. Press Save again to retry the outcome.`,
          );
      }
      setBusy(false);
      finish(
        plan.outcomeSkipped
          ? tx(
              "Call result saved. Call outcomes are switched off, so the deal, task and meeting were not changed.",
            )
          : choice === "next_steps"
            ? tx(
                "Call saved. Next steps agreed: the lead is now Hot. Next step task created.",
              )
            : tx("Call saved"),
      );
    } catch (e) {
      setBusy(false);
      setErr((e as Error).message);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !required) onSaved();
      }}
    >
      <DialogContent
        data-testid="log-call-dialog"
        data-step={step}
        className={required ? "[&>button:last-child]:hidden" : undefined}
        onEscapeKeyDown={(e) => required && e.preventDefault()}
        onPointerDownOutside={(e) => required && e.preventDefault()}
        onInteractOutside={(e) => required && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {step === 1
              ? tx("What happened on the call with %{0}?", {
                  "0": target.contactName,
                })
              : tx("How did the call with %{0} end?", {
                  "0": target.contactName,
                })}
          </DialogTitle>
          <DialogDescription>
            {pbx
              ? tx("Your answered call at %{0}. Pick how it ended.", {
                  "0": fmt(target.calledAt),
                })
              : step === 1
                ? tx("%{0}%{1}. Pick a result to continue.", {
                    "0":
                      target.source === "click"
                        ? tx("You clicked ")
                        : tx("Number: "),
                    "1": target.phone || tx("no phone number on this lead"),
                  })
                : tx("You spoke with the lead. Pick how the call ended.")}
          </DialogDescription>
        </DialogHeader>

        <Textarea
          placeholder={tx("Note (optional)")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          data-testid="log-call-note"
        />

        {step === 1 && (
          <div className="grid grid-cols-2 gap-2" data-testid="log-call-step1">
            {STEP1_OPTIONS.map((o) => {
              const Icon = ICONS1[o.value];
              return (
                <button
                  key={o.value}
                  type="button"
                  disabled={busy}
                  data-testid={`log-call-result-${o.value}`}
                  onClick={() => pickStep1(o.value)}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-md border p-3 text-start transition-colors hover:bg-muted disabled:opacity-60",
                    o.value === "reached" && "border-primary/60",
                  )}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <Icon className="size-4" />
                    {tx(o.label)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {tx(o.hint)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {step === 2 && (
          <>
            <div
              className="grid grid-cols-2 gap-2"
              data-testid="log-call-step2"
            >
              {STEP2_OPTIONS.map((o) => {
                const Icon = ICONS2[o.value];
                return (
                  <button
                    key={o.value}
                    type="button"
                    disabled={busy}
                    data-testid={`log-call-outcome-${o.value}`}
                    onClick={() => {
                      setChoice(o.value);
                      setErr(null);
                    }}
                    className={cn(
                      "flex flex-col items-start gap-1 rounded-md border p-3 text-start text-sm transition-colors",
                      choice === o.value
                        ? "border-primary bg-primary/10"
                        : "hover:bg-muted",
                    )}
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <Icon className="size-4" />
                      {tx(o.label)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {tx(o.hint)}
                    </span>
                  </button>
                );
              })}
            </div>
            {choice === "booked" && (
              <div className="space-y-1">
                <Label htmlFor="log-call-meeting">
                  {tx("Meeting date and time (required)")}
                </Label>
                <Input
                  id="log-call-meeting"
                  type="datetime-local"
                  value={meetingAt}
                  onChange={(e) => setMeetingAt(e.target.value)}
                />
              </div>
            )}
            {choice === "next_steps" && (
              <div className="space-y-1">
                <Label htmlFor="log-call-next-step">
                  {tx("Next step date and time (required)")}
                </Label>
                <Input
                  id="log-call-next-step"
                  type="datetime-local"
                  required
                  value={nextStepAt}
                  onChange={(e) => {
                    setNextStepAt(e.target.value);
                    setErr(null);
                  }}
                  data-testid="log-call-next-step"
                />
                <p
                  className="text-xs text-muted-foreground"
                  data-testid="log-call-next-step-hint"
                >
                  {tx("Your local time")}
                  {leadNextStep ? tx(". For the lead: ") + leadNextStep : ""}
                  {tx('. Creates a "Next step" task due at this time.')}
                </p>
              </div>
            )}
            {choice === "call_back" && (
              <div className="space-y-1">
                <Label htmlFor="log-call-callback">
                  {tx("Call back at (optional, creates a task)")}
                </Label>
                <Input
                  id="log-call-callback"
                  type="datetime-local"
                  value={callbackAt}
                  onChange={(e) => setCallbackAt(e.target.value)}
                />
              </div>
            )}
          </>
        )}

        {err && (
          <p className="text-sm text-destructive" data-testid="log-call-error">
            {err}
          </p>
        )}

        <DialogFooter className="sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            {step === 2 && !pbx && !resultDone && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                data-testid="log-call-back"
                onClick={() => {
                  setStep(1);
                  setErr(null);
                }}
              >
                <ArrowLeft className="size-4" />
                {tx("Back")}
              </Button>
            )}
            {onNotPlaced && step === 1 && (
              <Button
                variant="link"
                className="text-muted-foreground px-0"
                data-testid="call-not-placed"
                onClick={() => {
                  if (
                    window.confirm(
                      tx(
                        "Only use this if the call was not placed. Calls in the phone log without a result are flagged.",
                      ),
                    )
                  )
                    onNotPlaced();
                }}
              >
                {tx("I didn't place this call")}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {onLater && (
              <Button variant="ghost" onClick={onLater} disabled={busy}>
                {tx("Later")}
              </Button>
            )}
            {step === 2 && (
              <Button
                onClick={saveStep2}
                disabled={busy || !choice || settingsLoading}
                data-testid="log-call-save"
              >
                {busy ? tx("Saving…") : tx("Save")}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
