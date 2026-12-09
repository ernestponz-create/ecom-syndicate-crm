import { useEffect, useState } from "react";
import { useCreate, useNotify, useRefresh } from "ra-core";
import {
  Handshake,
  PhoneCall,
  PhoneMissed,
  PhoneOff,
  Voicemail,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { CALL_HOURS, getLeadLocalTime } from "./phoneTimezone";
import {
  CALL_REQUEST_EVENT,
  CALL_RESULT_EVENT,
  CALL_RESULTS,
  type CallRequest,
  type CallResultValue,
  type PendingCall,
  clearPendingCall,
  loadPendingCall,
  savePendingCall,
} from "./callGuardStore";
import { requestCallOutcome } from "../callReports/PendingOutcomesHost";

const ICONS: Record<CallResultValue, typeof PhoneCall> = {
  reached: PhoneCall,
  voicemail: Voicemail,
  no_answer: PhoneMissed,
  invalid: PhoneOff,
  next_steps_confirmed: Handshake,
};

const startCall = (req: CallRequest) => {
  savePendingCall({
    contactId: req.contactId,
    contactName: req.contactName,
    phone: req.e164,
    calledAt: new Date().toISOString(),
    source: "click",
  });
  try {
    window.location.assign(req.href);
  } catch {
    /* no tel: handler: the rep dials in Zoiper; the result is still required */
  }
};

/** Mounted once in the layout: calling-hours / invalid-number check, then the required result. */
export const CallGuardHost = () => {
  const [request, setRequest] = useState<CallRequest | null>(null);
  const [pending, setPending] = useState<PendingCall | null>(() =>
    loadPendingCall(),
  );

  useEffect(() => {
    const onRequest = (e: Event) => {
      const req = (e as CustomEvent<CallRequest>).detail;
      const info = getLeadLocalTime(req.number);
      if (info.withinCallHours === true && !req.phoneInvalid) {
        startCall(req);
      } else {
        setRequest(req);
      }
    };
    const onResult = (e: Event) =>
      setPending((e as CustomEvent<PendingCall>).detail);
    window.addEventListener(CALL_REQUEST_EVENT, onRequest);
    window.addEventListener(CALL_RESULT_EVENT, onResult);
    return () => {
      window.removeEventListener(CALL_REQUEST_EVENT, onRequest);
      window.removeEventListener(CALL_RESULT_EVENT, onResult);
    };
  }, []);

  return (
    <>
      {request && (
        <CallWarningDialog
          request={request}
          onCancel={() => setRequest(null)}
          onConfirm={() => {
            const r = request;
            setRequest(null);
            startCall(r);
          }}
        />
      )}
      {pending && !request && (
        <CallResultDialog pending={pending} onDone={() => setPending(null)} />
      )}
    </>
  );
};

const fmtHour = (h: number) =>
  `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;

const CallWarningDialog = ({
  request,
  onCancel,
  onConfirm,
}: {
  request: CallRequest;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  const info = getLeadLocalTime(request.number);
  const hoursProblem = info.withinCallHours !== true;
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent data-testid="call-warning-dialog">
        <DialogHeader>
          <DialogTitle>
            {request.phoneInvalid
              ? "This number is flagged invalid"
              : info.timeZone
                ? "Outside calling hours"
                : "Lead's local time unknown"}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm">
              {request.phoneInvalid && (
                <p>
                  {request.phoneInvalidReason ||
                    "This number was marked invalid"}
                  . It is left out of the call list. Fix the number on the lead,
                  or call only if you know it works.
                </p>
              )}
              {hoursProblem && info.timeZone && (
                <p>
                  It is <strong>{info.timeLabel}</strong> for{" "}
                  {request.contactName} ({info.place}, {info.zoneLabel}). Calls
                  are allowed only between {fmtHour(CALL_HOURS.start)} and{" "}
                  {fmtHour(CALL_HOURS.end)} in the lead's own time.
                </p>
              )}
              {hoursProblem && !info.timeZone && (
                <p>
                  We can't tell {request.contactName}'s time zone from this
                  number. Make sure it is between {fmtHour(CALL_HOURS.start)}{" "}
                  and {fmtHour(CALL_HOURS.end)} where they are.
                </p>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={onConfirm}
            data-testid="call-anyway"
          >
            Call anyway
          </Button>
          <Button onClick={onCancel} data-testid="dont-call">
            Don't call now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

const CallResultDialog = ({
  pending,
  onDone,
}: {
  pending: PendingCall;
  onDone: () => void;
}) => {
  const [result, setResult] = useState<CallResultValue | null>(null);
  const [note, setNote] = useState("");
  const [create, { isPending }] = useCreate();
  const notify = useNotify();
  const refresh = useRefresh();

  const save = () => {
    if (!result) return;
    create(
      "call_results",
      {
        data: {
          contact_id: pending.contactId,
          phone: pending.phone,
          result,
          note: note.trim() || null,
          called_at: pending.calledAt,
          source: pending.source,
        },
      },
      {
        onSuccess: () => {
          clearPendingCall();
          notify(
            result === "invalid"
              ? "Call result saved. The number is flagged invalid and left out of the call list."
              : result === "next_steps_confirmed"
                ? "Call result saved. Next steps confirmed: the lead is now Hot."
                : "Call result saved",
            { type: "success" },
          );
          onDone();
          refresh();
          if (result === "reached")
            requestCallOutcome({
              contactId: Number(pending.contactId),
              contactName: pending.contactName,
            });
        },
        onError: (e: unknown) => {
          notify(
            `Could not save the call result: ${(e as Error)?.message ?? e}`,
            { type: "error" },
          );
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={() => {
        /* required: closes only by saving */
      }}
    >
      <DialogContent
        className="[&>button:last-child]:hidden"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        data-testid="call-result-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            How did the call with {pending.contactName} go?
          </DialogTitle>
          <DialogDescription>
            {pending.source === "click" ? "You clicked " : "Number: "}
            {pending.phone}. Pick a result to continue. It is checked against
            the phone system's call log.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {CALL_RESULTS.map((r) => {
            const Icon = ICONS[r.value];
            const selected = result === r.value;
            return (
              <button
                key={r.value}
                type="button"
                data-testid={`call-result-${r.value}`}
                onClick={() => setResult(r.value)}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-md border p-3 text-left transition-colors",
                  selected
                    ? r.value === "invalid"
                      ? "border-red-600 bg-red-50 dark:bg-red-950"
                      : "border-primary bg-primary/10"
                    : "hover:bg-muted",
                )}
              >
                <span className="flex items-center gap-2 font-medium">
                  <Icon className="size-4" />
                  {r.label}
                </span>
                <span className="text-xs text-muted-foreground">{r.hint}</span>
              </button>
            );
          })}
        </div>
        <Textarea
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          data-testid="call-result-note"
        />
        <DialogFooter className="sm:justify-between gap-2">
          <Button
            variant="link"
            className="text-muted-foreground px-0"
            data-testid="call-not-placed"
            onClick={() => {
              if (
                window.confirm(
                  "Only use this if the call was not placed. Calls in the phone log without a result are flagged.",
                )
              ) {
                clearPendingCall();
                onDone();
              }
            }}
          >
            I didn't place this call
          </Button>
          <Button
            disabled={!result || isPending}
            onClick={save}
            data-testid="call-result-save"
          >
            Save result
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
