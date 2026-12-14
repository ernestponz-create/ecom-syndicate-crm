import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { CALL_HOURS, getLeadLocalTime } from "./phoneTimezone";
import {
  CALL_REQUEST_EVENT,
  CALL_RESULT_EVENT,
  type CallRequest,
  type PendingCall,
  clearPendingCall,
  loadPendingCall,
  savePendingCall,
} from "./callGuardStore";
import { LogCallDialog } from "./LogCallDialog";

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
}) => (
  <LogCallDialog
    target={{
      contactId: Number(pending.contactId),
      contactName: pending.contactName,
      phone: pending.phone,
      calledAt: pending.calledAt,
      source: pending.source,
    }}
    onSaved={() => {
      clearPendingCall();
      onDone();
    }}
    onNotPlaced={() => {
      clearPendingCall();
      onDone();
    }}
  />
);
