import { describe, expect, it } from "vitest";
import {
  canRelease,
  dollarsToCents,
  issueInvoice,
  isPaidInFull,
  markPaid,
  markVoid,
  newLedger,
  openContract,
  overrideCap,
  paidCents,
  remainingCents,
  setPrice,
  storedTotalCents,
  contractInvoices,
} from "./invoiceRules.ts";

describe("invoice contract rules", () => {
  it("locks the price on the first invoice and ignores a later raise while a balance remains", () => {
    const ledger = newLedger(1_000_000);
    const first = issueInvoice(ledger, {
      contactId: 7,
      amountCents: 400_000,
      startNewContract: false,
      salesId: 1,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.contract.lockedTotalCents).toBe(1_000_000);
    expect(markPaid(ledger, first.invoice.id)).toBeNull();

    const second = issueInvoice(ledger, {
      contactId: 7,
      amountCents: 300_000,
      startNewContract: false,
      salesId: 2,
    });
    expect(second.ok).toBe(true);

    expect(setPrice(ledger, 1_200_000, 1, true)).toBeNull();
    expect(ledger.priceCents).toBe(1_200_000);
    expect(ledger.priceHistory).toEqual([
      { oldCents: 1_000_000, newCents: 1_200_000, salesId: 1 },
    ]);

    const open = openContract(ledger, 7)!;
    expect(open.lockedTotalCents).toBe(1_000_000);
    const inv = contractInvoices(ledger, open.id);
    expect(paidCents(inv)).toBe(400_000);
    expect(remainingCents(open.lockedTotalCents, inv)).toBe(300_000);

    const tooMuch = issueInvoice(ledger, {
      contactId: 7,
      amountCents: 300_001,
      startNewContract: false,
      salesId: 2,
    });
    expect(tooMuch).toEqual({ ok: false, code: "exceeds_cap" });

    const rest = issueInvoice(ledger, {
      contactId: 7,
      amountCents: 300_000,
      startNewContract: false,
      salesId: 2,
    });
    expect(rest.ok).toBe(true);
    if (!rest.ok) return;
    expect(rest.invoice.amountCents).toBe(300_000);
    expect(rest.contract.lockedTotalCents).toBe(1_000_000);

    // A different client, with no contract yet, gets the new price.
    const other = issueInvoice(ledger, {
      contactId: 8,
      amountCents: 1_200_000,
      startNewContract: false,
      salesId: 1,
    });
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    expect(other.contract.lockedTotalCents).toBe(1_200_000);
  });

  it("starts a new contract at the current price only after the previous one is paid in full, and only when asked", () => {
    const ledger = newLedger(1_000_000);
    const issued = issueInvoice(ledger, {
      contactId: 3,
      amountCents: 1_000_000,
      startNewContract: false,
      salesId: 1,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(markPaid(ledger, issued.invoice.id)).toBeNull();

    const settled = ledger.contracts[0];
    expect(settled.status).toBe("settled");
    expect(isPaidInFull(settled, contractInvoices(ledger, settled.id))).toBe(
      true,
    );

    expect(setPrice(ledger, 1_200_000, 9, true)).toBeNull();

    const accidental = issueInvoice(ledger, {
      contactId: 3,
      amountCents: 1_200_000,
      startNewContract: false,
      salesId: 1,
    });
    expect(accidental).toEqual({ ok: false, code: "needs_new_contract" });

    const next = issueInvoice(ledger, {
      contactId: 3,
      amountCents: 500_000,
      startNewContract: true,
      salesId: 1,
    });
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.contract.id).not.toBe(settled.id);
    expect(next.contract.lockedTotalCents).toBe(1_200_000);
    expect(settled.lockedTotalCents).toBe(1_000_000);
    expect(ledger.invoices[0].amountCents).toBe(1_000_000);

    expect(storedTotalCents(ledger.invoices, (i) => i.status === "paid")).toBe(
      1_000_000,
    );
    expect(storedTotalCents(ledger.invoices)).toBe(1_500_000);
  });

  it("releases the lock when nothing was paid and every invoice was voided", () => {
    const ledger = newLedger(1_000_000);
    const issued = issueInvoice(ledger, {
      contactId: 4,
      amountCents: 200_000,
      startNewContract: false,
      salesId: 1,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(markVoid(ledger, issued.invoice.id)).toBeNull();
    expect(ledger.contracts[0].status).toBe("released");
    expect(canRelease(contractInvoices(ledger, ledger.contracts[0].id))).toBe(
      true,
    );

    setPrice(ledger, 900_000, 1, true);
    const again = issueInvoice(ledger, {
      contactId: 4,
      amountCents: 900_000,
      startNewContract: false,
      salesId: 1,
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.contract.lockedTotalCents).toBe(900_000);
    expect(ledger.invoices[0].amountCents).toBe(200_000);
  });

  it("lets an admin override an open contract, never below open plus paid, and refuses a non-admin", () => {
    const ledger = newLedger(1_000_000);
    const issued = issueInvoice(ledger, {
      contactId: 5,
      amountCents: 250_000,
      startNewContract: false,
      salesId: 2,
    });
    expect(issued.ok).toBe(true);
    expect(setPrice(ledger, 800_000, 2, false)).toBe("admin_only");
    expect(overrideCap(ledger, 5, 800_000, 2, false)).toBe("admin_only");
    expect(overrideCap(ledger, 5, 200_000, 1, true)).toBe("below_committed");
    expect(overrideCap(ledger, 5, 800_000, 1, true)).toBeNull();
    expect(openContract(ledger, 5)!.lockedTotalCents).toBe(800_000);
    expect(ledger.capHistory[0]).toMatchObject({
      oldCents: 1_000_000,
      newCents: 800_000,
      salesId: 1,
    });
  });

  it("parses dollar amounts", () => {
    expect(dollarsToCents("10000")).toBe(1_000_000);
    expect(dollarsToCents("2500.5")).toBe(250_050);
    expect(dollarsToCents("0")).toBeNull();
    expect(dollarsToCents("10.999")).toBeNull();
  });
});
