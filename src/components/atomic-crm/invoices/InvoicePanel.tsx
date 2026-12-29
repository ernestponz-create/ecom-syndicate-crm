import { useMemo, useState } from "react";
import {
  useGetIdentity,
  useGetList,
  useGetOne,
  useNotify,
  useRecordContext,
} from "ra-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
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
  dollarsToCents,
  formatUsd,
  type ContractRow,
  type InvoiceRow,
} from "./invoiceFormat";

import { tx } from "@/components/atomic-crm/i18n/tx";

const STATUS_LABEL: Record<InvoiceRow["status"], string> = {
  sending: "Sending",
  sent: "Sent",
  paid: "Paid",
  void: "Void",
  failed: "Failed",
};

const firstEmail = (c: Contact) =>
  (c.email_jsonb ?? []).find((e) => (e?.email ?? "").trim())?.email?.trim() ??
  "";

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

/** Contact page: send an invoice, and show paid, remaining, status, and link. */
export const InvoicePanel = () => {
  const record = useRecordContext<Contact>();
  const { identity } = useGetIdentity();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [kind, setKind] = useState<"full" | "partial">("full");
  const [partial, setPartial] = useState("");
  const [newContract, setNewContract] = useState(false);
  const [idem, setIdem] = useState("");
  const [override, setOverride] = useState("");

  const { data: status } = useQuery({
    queryKey: ["invoice-status"],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "airwallex-invoice",
        { body: { action: "status" } },
      );
      if (error) return { configured: false, max_total_cents: 1_000_000 };
      return data as { configured: boolean; max_total_cents: number };
    },
    staleTime: 30_000,
  });

  const { data: settings } = useGetOne<{ id: number; max_total_cents: number }>(
    "invoice_settings",
    { id: 1 },
    { retry: false },
  );

  const { data: contracts } = useGetList<ContractRow>(
    "invoice_contracts",
    {
      pagination: { page: 1, perPage: 20 },
      sort: { field: "id", order: "DESC" },
      filter: { contact_id: record?.id },
    },
    { enabled: record?.id != null, retry: false },
  );
  const { data: invoices } = useGetList<InvoiceRow>(
    "invoices",
    {
      pagination: { page: 1, perPage: 50 },
      sort: { field: "created_at", order: "DESC" },
      filter: { contact_id: record?.id },
    },
    { enabled: record?.id != null, retry: false, refetchInterval: 30_000 },
  );

  const openContract = contracts?.find((c) => c.status === "open") ?? null;
  const latest = contracts?.[0] ?? null;
  const paidUp = !openContract && latest?.status === "settled";

  const totals = useMemo(() => {
    const rows = invoices ?? [];
    const scope = openContract
      ? rows.filter((i) => i.contract_id === openContract.id)
      : paidUp && latest
        ? rows.filter((i) => i.contract_id === latest.id)
        : [];
    const paid = scope
      .filter((i) => i.status === "paid")
      .reduce((n, i) => n + i.amount_cents, 0);
    const awaiting = scope
      .filter((i) => i.status === "sending" || i.status === "sent")
      .reduce((n, i) => n + i.amount_cents, 0);
    const locked =
      openContract?.locked_total_cents ??
      (paidUp ? latest?.locked_total_cents : null) ??
      settings?.max_total_cents ??
      status?.max_total_cents ??
      1_000_000;
    const balanceOwed = Math.max(0, locked - paid);
    const leftToInvoice = paidUp ? 0 : Math.max(0, locked - paid - awaiting);
    const lifetimePaid = rows
      .filter((i) => i.status === "paid")
      .reduce((n, i) => n + i.amount_cents, 0);
    return { paid, awaiting, balanceOwed, leftToInvoice, locked, lifetimePaid };
  }, [
    invoices,
    openContract,
    paidUp,
    latest,
    settings?.max_total_cents,
    status?.max_total_cents,
  ]);

  if (!record || !identity) return null;

  const email = firstEmail(record);
  const name = [
    record.first_name,
    record.last_name === "-" ? "" : record.last_name,
  ]
    .filter(Boolean)
    .join(" ");
  // Demo has no edge functions. Show the confirmation UI; a send still cannot leave the browser.
  const configured =
    status?.configured === true || import.meta.env.VITE_IS_DEMO === "true";
  const dnc = record.status === "dnc";
  const remainingForSend = paidUp
    ? (settings?.max_total_cents ?? status?.max_total_cents ?? 1_000_000)
    : totals.leftToInvoice;

  let disabledWhy: string | null = null;
  if (!configured) disabledWhy = "Invoicing is not connected yet";
  else if (!email) disabledWhy = "Add an email address to this contact first";
  else if (dnc) disabledWhy = "This contact is marked do not contact";
  else if (!paidUp && totals.leftToInvoice < 1)
    disabledWhy = "Nothing left to invoice on this contract";

  const amountCents =
    kind === "full" ? remainingForSend : (dollarsToCents(partial) ?? 0);

  const send = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "airwallex-invoice",
        {
          body: {
            action: "send",
            contact_id: Number(record.id),
            amount_cents: amountCents,
            idempotency_key: idem,
            start_new_contract: paidUp && newContract,
          },
        },
      );
      if (error) {
        setProblem((await functionError(error)).message);
        return;
      }
      if (!data?.ok) {
        setProblem(data?.message ?? "Could not send the invoice");
        return;
      }
      setOpen(false);
      queryClient.invalidateQueries();
      notify(tx("Invoice sent"), { type: "success" });
    } finally {
      setBusy(false);
    }
  };

  const voidInvoice = async (id: number) => {
    setBusy(true);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "airwallex-invoice",
        { body: { action: "void", invoice_id: id } },
      );
      if (error || !data?.ok) {
        notify(
          (error ? (await functionError(error)).message : data?.message) ??
            tx("Could not void the invoice"),
          { type: "warning" },
        );
        return;
      }
      queryClient.invalidateQueries();
    } finally {
      setBusy(false);
    }
  };

  const saveOverride = async () => {
    const cents = dollarsToCents(override);
    if (!cents) return;
    setBusy(true);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "airwallex-invoice",
        {
          body: {
            action: "override_cap",
            contact_id: Number(record.id),
            locked_total_cents: cents,
          },
        },
      );
      if (error || !data?.ok) {
        notify(
          (error ? (await functionError(error)).message : data?.message) ??
            tx("Could not change the locked total"),
          { type: "warning" },
        );
        return;
      }
      setOverride("");
      queryClient.invalidateQueries();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="invoice-panel">
      <div className="text-sm" data-testid="invoice-balance">
        <div>
          {tx("Paid")} {formatUsd(totals.paid)}
        </div>
        <div>
          {tx("Balance owed")} {formatUsd(totals.balanceOwed)}
        </div>
        <div>
          {tx("Awaiting payment")} {formatUsd(totals.awaiting)}
        </div>
        <div>
          {tx("Left to invoice")} {formatUsd(totals.leftToInvoice)}
        </div>
        <div className="text-xs text-muted-foreground">
          {tx("Contract total")} {formatUsd(totals.locked)}
          {totals.lifetimePaid !== totals.paid
            ? ` · ${tx("Paid across contracts")} ${formatUsd(totals.lifetimePaid)}`
            : ""}
        </div>
      </div>

      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabledWhy != null}
          onClick={() => {
            setProblem(null);
            setKind("full");
            setPartial("");
            setNewContract(false);
            setIdem(crypto.randomUUID());
            setOpen(true);
          }}
          data-testid="send-invoice-button"
        >
          <Receipt className="size-4" />
          {tx("Send invoice")}
        </Button>
        {disabledWhy && (
          <div
            className="text-xs text-muted-foreground mt-1"
            data-testid="send-invoice-why"
          >
            {disabledWhy}
          </div>
        )}
      </div>

      {(invoices ?? []).length > 0 && (
        <ul className="flex flex-col gap-2" data-testid="invoice-list">
          {(invoices ?? []).map((inv) => (
            <li key={inv.id} className="text-xs border rounded-md p-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium">
                  {formatUsd(inv.amount_cents)}
                </span>
                <Badge
                  variant={
                    inv.status === "paid"
                      ? "default"
                      : inv.status === "failed" || inv.status === "void"
                        ? "destructive"
                        : "secondary"
                  }
                  data-testid={`invoice-status-${inv.id}`}
                >
                  {tx(STATUS_LABEL[inv.status])}
                </Badge>
              </div>
              {inv.hosted_url && (
                <a
                  className="underline inline-flex items-center gap-1 mt-1"
                  href={inv.hosted_url}
                  target="_blank"
                  rel="noreferrer"
                  data-testid={`invoice-link-${inv.id}`}
                >
                  {tx("Payment link")} <ExternalLink className="size-3" />
                </a>
              )}
              {identity.administrator && inv.status === "sent" && (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="link"
                    className="h-auto p-0"
                    disabled={busy}
                    onClick={() => voidInvoice(inv.id)}
                    data-testid={`void-invoice-${inv.id}`}
                  >
                    {tx("Void invoice")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {identity.administrator && openContract && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="invoice-override">
            {tx("Override locked total")}
          </Label>
          <div className="flex gap-2">
            <Input
              id="invoice-override"
              data-testid="invoice-override"
              inputMode="decimal"
              value={override}
              onChange={(e) => setOverride(e.target.value)}
              placeholder={String(openContract.locked_total_cents / 100)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !dollarsToCents(override)}
              onClick={saveOverride}
            >
              {tx("Save")}
            </Button>
          </div>
        </div>
      )}

      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent data-testid="send-invoice-dialog">
          <DialogHeader>
            <DialogTitle>{tx("Send invoice")}</DialogTitle>
            <DialogDescription>
              {tx(
                "Confirm the recipient and the amount before anything is sent.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 text-sm">
            <div data-testid="invoice-confirm-recipient">
              <div>
                {tx("Recipient")}: <b>{name || email}</b>
              </div>
              <div>
                {tx("Email")}: <b>{email}</b>
              </div>
              <div>
                {tx("Amount")}: <b>{formatUsd(amountCents || 0)}</b>
              </div>
              <div>
                {tx("Paid")}: <b>{formatUsd(totals.paid)}</b>
              </div>
              <div>
                {tx("Balance owed")}: <b>{formatUsd(totals.balanceOwed)}</b>
              </div>
              <div>
                {tx("Awaiting payment")}: <b>{formatUsd(totals.awaiting)}</b>
              </div>
              <div>
                {tx("Left to invoice")}:{" "}
                <b>{formatUsd(totals.leftToInvoice)}</b>
              </div>
            </div>
            {paidUp && (
              <label className="flex items-start gap-2">
                <Checkbox
                  checked={newContract}
                  onCheckedChange={(v) => setNewContract(v === true)}
                  data-testid="invoice-new-contract"
                />
                <span>
                  {tx(
                    "This client has paid in full. Start a new contract at the current price of",
                  )}{" "}
                  {formatUsd(remainingForSend)}.
                </span>
              </label>
            )}
            <RadioGroup
              value={kind}
              onValueChange={(v) => setKind(v as "full" | "partial")}
              className="gap-2"
            >
              <label className="flex items-center gap-2">
                <RadioGroupItem
                  value="full"
                  data-testid="invoice-amount-full"
                />
                {tx("Left to invoice")} {formatUsd(remainingForSend)}
              </label>
              <label className="flex items-center gap-2">
                <RadioGroupItem
                  value="partial"
                  data-testid="invoice-amount-partial"
                />
                {tx("Partial amount")}
              </label>
            </RadioGroup>
            {kind === "partial" && (
              <Input
                data-testid="invoice-partial-amount"
                inputMode="decimal"
                value={partial}
                onChange={(e) => setPartial(e.target.value)}
                placeholder="2500.00"
              />
            )}
          </div>
          {problem && (
            <div
              className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm"
              data-testid="send-invoice-problem"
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
              disabled={
                busy ||
                amountCents < 1 ||
                amountCents > remainingForSend ||
                (paidUp && !newContract)
              }
              onClick={send}
              data-testid="send-invoice-confirm"
            >
              {busy ? tx("Sending…") : tx("Send invoice")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
