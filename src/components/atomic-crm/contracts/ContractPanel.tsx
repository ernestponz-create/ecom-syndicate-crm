import { useState } from "react";
import {
  useGetIdentity,
  useGetList,
  useGetOne,
  useNotify,
  useRecordContext,
} from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileSignature } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getSupabaseClient } from "../providers/supabase/supabase";
import type { Contact } from "../types";
import {
  contractStatusText,
  contractTone,
  isActiveContract,
  type ContractRow,
  type ContractSettingsRow,
} from "./contractStatus";

import { tx, formatDateTime } from "@/components/atomic-crm/i18n/tx";

type EventRow = {
  id: number;
  event: string;
  detail: string | null;
  at: string;
};

const EVENT_LABEL: Record<string, string> = {
  sent: tx("Sent"),
  provider_signed: tx("Gavriel signed"),
  lead_signed: tx("Lead signed"),
  completed: tx("Fully signed"),
  declined: tx("Declined"),
  expired: tx("Expired"),
  failed: tx("Could not send"),
};
const STATUS_LABEL: Record<string, string> = {
  sending: tx("Sending"),
  sent: tx("Sent"),
  provider_signed: tx("Gavriel signed"),
  lead_signed: tx("Lead signed"),
  completed: tx("Signed"),
  declined: tx("Declined"),
  expired: tx("Expired"),
  failed: tx("Failed"),
};

const fmt = (iso: string) =>
  formatDateTime(new Date(iso), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

const firstEmail = (c: Contact) =>
  (c.email_jsonb ?? []).find((e) => (e?.email ?? "").trim())?.email?.trim() ??
  "";

/** YYYY-MM-DD in America/New_York, for the date input's default. */
const todayYmd = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });

// supabase-js hides the function's JSON body in error.context; read the plain message from it.
async function functionError(
  error: any,
): Promise<{ code?: string; message: string }> {
  try {
    const body = await error?.context?.json?.();
    if (body?.message) return { code: body.code, message: body.message };
  } catch {
    /* fall through */
  }
  return { message: "Something went wrong. Please try again." };
}

/**
 * Lead page: "Send contract" (DocuSeal e-signature) + status of the latest contract.
 * Behind contract_settings.enabled: while it is off the button is visible but disabled
 * (the docuseal-send function also refuses with a clear message).
 */
export const ContractPanel = () => {
  const record = useRecordContext<Contact>();
  const { identity } = useGetIdentity();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [paymentOption, setPaymentOption] = useState<
    "Option A" | "Option B" | ""
  >("");
  const [effectiveDate, setEffectiveDate] = useState(todayYmd);

  const { data: settings } = useGetOne<ContractSettingsRow>(
    "contract_settings",
    { id: 1 },
  );
  const { data: contracts } = useGetList<ContractRow>(
    "contract_submissions",
    {
      pagination: { page: 1, perPage: 5 },
      sort: { field: "created_at", order: "DESC" },
      filter: { contact_id: record?.id },
    },
    {
      enabled: record?.id != null,
      refetchInterval: 30_000,
    },
  );
  const latest = contracts?.[0];
  const { data: events } = useGetList<EventRow>(
    "contract_events",
    {
      pagination: { page: 1, perPage: 20 },
      sort: { field: "at", order: "ASC" },
      filter: { contract_id: latest?.id },
    },
    { enabled: latest?.id != null, refetchInterval: 30_000 },
  );

  if (!record || !identity) return null;

  const isOwner = identity.administrator || record.sales_id === identity.id;
  // A rep sees the button only on their own leads; admins on all.
  if (!isOwner)
    return latest ? (
      <Status latest={latest} record={record} events={events} admin={false} />
    ) : null;

  const email = firstEmail(record);
  const live = settings?.enabled === true;
  const active = isActiveContract(latest?.status);
  const name = [
    record.first_name,
    record.last_name === "-" ? "" : record.last_name,
  ]
    .filter(Boolean)
    .join(" ");

  let disabledWhy: string | null = null;
  if (!live) disabledWhy = "Not live yet: waiting for the signing server";
  else if (!email) disabledWhy = "Add an email address to this lead first";
  else if (active) disabledWhy = "A contract is already in progress";

  const send = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "docuseal-send",
        {
          body: {
            action: "send",
            contact_id: Number(record.id),
            payment_option: paymentOption,
            effective_date: effectiveDate,
          },
        },
      );
      if (error) {
        setProblem((await functionError(error)).message);
        return;
      }
      if (!data?.ok) {
        setProblem(data?.message ?? "Could not send the contract");
        return;
      }
      setOpen(false);
      queryClient.invalidateQueries();
      notify(
        tx("Contract sent. Gavriel signs first, then %{0} gets it.", {
          "0": name || "the lead",
        }),
        { type: "success" },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="contract-panel">
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabledWhy != null}
          onClick={() => {
            setProblem(null);
            setPaymentOption("");
            setEffectiveDate(todayYmd());
            setOpen(true);
          }}
          data-testid="send-contract-button"
        >
          <FileSignature className="size-4" />
          {latest && !active ? tx("Send contract again") : tx("Send contract")}
        </Button>
        {disabledWhy && (
          <div
            className="text-xs text-muted-foreground mt-1"
            data-testid="send-contract-why"
          >
            {disabledWhy}
          </div>
        )}
      </div>

      {latest && (
        <Status
          latest={latest}
          record={record}
          events={events}
          admin={!!identity.administrator}
        />
      )}

      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent data-testid="send-contract-dialog">
          <DialogHeader>
            <DialogTitle>
              {tx("Send contract to")} {name || email}?
            </DialogTitle>
            <DialogDescription>
              {tx(
                "The agreement is filled in with this lead's details (name, email, phone, company and address if we have them) and the plan and fee. Gavriel signs first and gets the email now;",
              )}{" "}
              {name || tx("the lead")} {tx("gets their email at")}{" "}
              <b>{email}</b>{" "}
              {tx(
                "as soon as Gavriel has signed. The lead types their address when they sign, if we do not already have it.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-1">
            <div className="flex flex-col gap-2">
              <Label htmlFor="send-contract-effective-date">
                {tx("Effective date")}{" "}
                <span className="text-destructive">*</span>
              </Label>
              <Input
                id="send-contract-effective-date"
                data-testid="send-contract-effective-date"
                type="date"
                required
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label>
                {tx("Payment option")}{" "}
                <span className="text-destructive">*</span>
              </Label>
              <RadioGroup
                value={paymentOption}
                onValueChange={(v) =>
                  setPaymentOption(v as "Option A" | "Option B")
                }
                className="gap-2"
                data-testid="send-contract-payment-option"
              >
                <label className="flex items-start gap-2 text-sm cursor-pointer">
                  <RadioGroupItem
                    value="Option A"
                    id="send-contract-option-a"
                    data-testid="send-contract-option-a"
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">{tx("Option A")}</span>{" "}
                    {tx("— paid in full: $10,000 upfront on signing")}
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm cursor-pointer">
                  <RadioGroupItem
                    value="Option B"
                    id="send-contract-option-b"
                    data-testid="send-contract-option-b"
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">{tx("Option B")}</span>{" "}
                    {tx("— $5,000 upfront, then 12 monthly installments")}
                  </span>
                </label>
              </RadioGroup>
            </div>
          </div>
          {problem && (
            <div
              className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm"
              data-testid="send-contract-problem"
            >
              {problem}
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {tx("Cancel")}
            </Button>
            <Button
              type="button"
              disabled={busy || !paymentOption || !effectiveDate}
              onClick={send}
              data-testid="send-contract-confirm"
            >
              {busy ? tx("Sending…") : tx("Send contract")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const Status = ({
  latest,
  record,
  events,
  admin,
}: {
  latest: ContractRow;
  record: Contact;
  events?: EventRow[];
  admin: boolean;
}) => {
  const notify = useNotify();
  const [opening, setOpening] = useState(false);
  const tone = contractTone(latest.status);

  const openPdf = async () => {
    setOpening(true);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "docuseal-send",
        {
          body: { action: "link", contract_id: latest.id },
        },
      );
      if (error || !data?.url) {
        notify(
          (error ? (await functionError(error)).message : data?.message) ??
            tx("No document yet"),
          { type: "warning" },
        );
        return;
      }
      window.open(data.url, "_blank", "noopener");
    } finally {
      setOpening(false);
    }
  };

  return (
    <div
      className="text-sm"
      data-testid="contract-status"
      data-status={latest.status}
    >
      <div className="flex items-center gap-2 flex-wrap">
        <Badge
          variant={
            tone === "ok"
              ? "default"
              : tone === "bad"
                ? "destructive"
                : "secondary"
          }
        >
          {STATUS_LABEL[latest.status] ?? latest.status}
        </Badge>
        <span>{contractStatusText(latest, record.first_name ?? "")}</span>
      </div>
      {latest.status === "failed" && latest.error && (
        <div className="text-xs text-muted-foreground mt-1">{latest.error}</div>
      )}
      {events && events.length > 0 && (
        <ul className="mt-1 text-xs text-muted-foreground">
          {events.map((e) => (
            <li key={e.id}>
              {fmt(e.at)}: {EVENT_LABEL[e.event] ?? e.event}
              {e.detail ? ` (${e.detail})` : ""}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-1 flex gap-3">
        {latest.status === "completed" && (
          <Button
            type="button"
            size="sm"
            variant="link"
            className="h-auto p-0"
            disabled={opening}
            onClick={openPdf}
            data-testid="open-signed-pdf"
          >
            {tx("Open signed PDF")}
          </Button>
        )}
        {admin && latest.submission_url && (
          <a
            className="text-xs underline inline-flex items-center gap-1"
            href={latest.submission_url}
            target="_blank"
            rel="noreferrer"
          >
            {tx("Open in DocuSeal")} <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </div>
  );
};
