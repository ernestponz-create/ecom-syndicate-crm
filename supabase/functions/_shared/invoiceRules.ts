// Invoice contract rules. Pure functions: no Deno, no network.
// A contract is one billing period for one client. Its locked total is the
// admin price at the moment the contract's first invoice is issued. Later
// price changes apply only to a new contract. Open + paid on the current
// contract cannot exceed that locked total. Amounts already stored never change.

export const DEFAULT_MAX_CENTS = 1_000_000;
export const CURRENCY = "USD";
export const INVOICE_DESCRIPTION =
  "The Ecom Syndicate managed ecommerce, annual retainer";

export type InvoiceStatus = "sending" | "sent" | "paid" | "void" | "failed";
export type ContractStatus = "open" | "settled" | "released";

export type LedgerInvoice = {
  id: number;
  contractId: number;
  amountCents: number;
  status: InvoiceStatus;
};

export type LedgerContract = {
  id: number;
  contactId: number;
  lockedTotalCents: number;
  status: ContractStatus;
};

export type Ledger = {
  priceCents: number;
  nextContractId: number;
  nextInvoiceId: number;
  contracts: LedgerContract[];
  invoices: LedgerInvoice[];
  priceHistory: {
    oldCents: number;
    newCents: number;
    salesId: number;
  }[];
  capHistory: {
    contractId: number;
    oldCents: number;
    newCents: number;
    salesId: number;
  }[];
};

export const newLedger = (priceCents = DEFAULT_MAX_CENTS): Ledger => ({
  priceCents,
  nextContractId: 1,
  nextInvoiceId: 1,
  contracts: [],
  invoices: [],
  priceHistory: [],
  capHistory: [],
});

export const countsTowardCap = (status: InvoiceStatus) =>
  status === "sending" || status === "sent" || status === "paid";

export const contractInvoices = (ledger: Ledger, contractId: number) =>
  ledger.invoices.filter((i) => i.contractId === contractId);

export const sumCents = (
  invoices: LedgerInvoice[],
  pred: (i: LedgerInvoice) => boolean,
) => invoices.filter(pred).reduce((n, i) => n + i.amountCents, 0);

export const openPlusPaid = (invoices: LedgerInvoice[]) =>
  sumCents(invoices, (i) => countsTowardCap(i.status));

export const paidCents = (invoices: LedgerInvoice[]) =>
  sumCents(invoices, (i) => i.status === "paid");

export const remainingCents = (locked: number, invoices: LedgerInvoice[]) =>
  Math.max(0, locked - openPlusPaid(invoices));

/** Paid in full: paid invoices cover the locked total, and nothing is still open. */
export const isPaidInFull = (
  contract: LedgerContract,
  invoices: LedgerInvoice[],
) =>
  paidCents(invoices) >= contract.lockedTotalCents &&
  !invoices.some((i) => i.status === "sending" || i.status === "sent");

/** No paid invoice, and nothing still open or in flight: the lock can be released. */
export const canRelease = (invoices: LedgerInvoice[]) =>
  paidCents(invoices) === 0 &&
  !invoices.some((i) => i.status === "sending" || i.status === "sent");

export const openContract = (ledger: Ledger, contactId: number) =>
  ledger.contracts.find(
    (c) => c.contactId === contactId && c.status === "open",
  ) ?? null;

export const latestContract = (ledger: Ledger, contactId: number) => {
  const rows = ledger.contracts.filter((c) => c.contactId === contactId);
  return rows.length ? rows[rows.length - 1] : null;
};

export function setPrice(
  ledger: Ledger,
  newCents: number,
  salesId: number,
  isAdmin: boolean,
): string | null {
  if (!isAdmin) return "admin_only";
  if (!Number.isInteger(newCents) || newCents < 1) return "bad_amount";
  if (newCents === ledger.priceCents) return null;
  ledger.priceHistory.push({
    oldCents: ledger.priceCents,
    newCents,
    salesId,
  });
  ledger.priceCents = newCents;
  return null;
}

export function overrideCap(
  ledger: Ledger,
  contactId: number,
  newCents: number,
  salesId: number,
  isAdmin: boolean,
): string | null {
  if (!isAdmin) return "admin_only";
  if (!Number.isInteger(newCents) || newCents < 1) return "bad_amount";
  const contract = openContract(ledger, contactId);
  if (!contract) return "no_open_contract";
  const floor = openPlusPaid(contractInvoices(ledger, contract.id));
  if (newCents < floor) return "below_committed";
  if (newCents === contract.lockedTotalCents) return null;
  ledger.capHistory.push({
    contractId: contract.id,
    oldCents: contract.lockedTotalCents,
    newCents,
    salesId,
  });
  contract.lockedTotalCents = newCents;
  refreshContract(ledger, contract);
  return null;
}

function refreshContract(ledger: Ledger, contract: LedgerContract) {
  if (contract.status !== "open") return;
  const inv = contractInvoices(ledger, contract.id);
  if (isPaidInFull(contract, inv)) contract.status = "settled";
  else if (inv.length > 0 && canRelease(inv)) contract.status = "released";
}

export type IssueRequest = {
  contactId: number;
  amountCents: number;
  startNewContract: boolean;
  salesId: number;
};

export type IssueResult =
  | { ok: true; invoice: LedgerInvoice; contract: LedgerContract }
  | { ok: false; code: string };

/**
 * Issue one invoice. A client with a remaining balance stays on the open
 * contract. A paid-up client is refused unless startNewContract is true, in
 * which case a new contract locks the current admin price.
 */
export function issueInvoice(ledger: Ledger, req: IssueRequest): IssueResult {
  if (!Number.isInteger(req.amountCents) || req.amountCents < 1)
    return { ok: false, code: "bad_amount" };

  let contract = openContract(ledger, req.contactId);
  const latest = latestContract(ledger, req.contactId);

  if (!contract) {
    if (latest?.status === "settled" && !req.startNewContract)
      return { ok: false, code: "needs_new_contract" };
    contract = {
      id: ledger.nextContractId++,
      contactId: req.contactId,
      lockedTotalCents: ledger.priceCents,
      status: "open",
    };
    ledger.contracts.push(contract);
  } else if (req.startNewContract) {
    return { ok: false, code: "contract_still_open" };
  }

  const inv = contractInvoices(ledger, contract.id);
  if (req.amountCents > remainingCents(contract.lockedTotalCents, inv))
    return { ok: false, code: "exceeds_cap" };

  const invoice: LedgerInvoice = {
    id: ledger.nextInvoiceId++,
    contractId: contract.id,
    amountCents: req.amountCents,
    status: "sent",
  };
  ledger.invoices.push(invoice);
  return { ok: true, invoice, contract };
}

export function markPaid(ledger: Ledger, invoiceId: number): string | null {
  const invoice = ledger.invoices.find((i) => i.id === invoiceId);
  if (!invoice) return "not_found";
  if (invoice.status === "paid") return null;
  if (invoice.status !== "sent") return "not_payable";
  invoice.status = "paid";
  const contract = ledger.contracts.find((c) => c.id === invoice.contractId);
  if (contract) refreshContract(ledger, contract);
  return null;
}

export function markVoid(ledger: Ledger, invoiceId: number): string | null {
  const invoice = ledger.invoices.find((i) => i.id === invoiceId);
  if (!invoice) return "not_found";
  if (invoice.status === "void") return null;
  if (invoice.status !== "sent") return "not_voidable";
  invoice.status = "void";
  const contract = ledger.contracts.find((c) => c.id === invoice.contractId);
  if (contract) refreshContract(ledger, contract);
  return null;
}

/** Sum of stored invoice amounts. Never reads the current admin price. */
export const storedTotalCents = (
  invoices: LedgerInvoice[],
  pred: (i: LedgerInvoice) => boolean = () => true,
) => sumCents(invoices, pred);

export function parseAmountCents(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    return n >= 1 ? n : null;
  }
  return null;
}

/** Dollars string such as "2500" or "2500.50" to cents. */
export function dollarsToCents(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [d, c = ""] = s.split(".");
  const cents = Number(d) * 100 + Number((c + "00").slice(0, 2));
  return cents >= 1 ? cents : null;
}

export function formatUsd(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}
