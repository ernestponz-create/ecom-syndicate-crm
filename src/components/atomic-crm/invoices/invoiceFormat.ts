export const formatUsd = (cents: number) =>
  (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });

export const dollarsToCents = (raw: string): number | null => {
  const s = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [d, c = ""] = s.split(".");
  const cents = Number(d) * 100 + Number((c + "00").slice(0, 2));
  return cents >= 1 ? cents : null;
};

export type InvoiceRow = {
  id: number;
  contract_id: number;
  contact_id: number;
  amount_cents: number;
  currency: string;
  status: "sending" | "sent" | "paid" | "void" | "failed";
  hosted_url: string | null;
  invoice_number: string | null;
  recipient_name: string | null;
  recipient_email: string | null;
  sent_by_sales_id: number | null;
  error: string | null;
  created_at: string;
};

export type ContractRow = {
  id: number;
  contact_id: number;
  locked_total_cents: number;
  status: "open" | "settled" | "released";
  started_at: string;
};

export const countsTowardCap = (status: InvoiceRow["status"]) =>
  status === "sending" || status === "sent" || status === "paid";
