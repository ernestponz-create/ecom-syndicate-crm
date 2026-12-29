import { Link } from "react-router";
import { Receipt } from "lucide-react";
import { RelativeDate } from "../misc/RelativeDate";
import type { ActivityInvoiceEvent } from "../types";
import { formatUsd } from "../invoices/invoiceFormat";

import { tx } from "@/components/atomic-crm/i18n/tx";

export function ActivityLogInvoice({
  activity,
}: {
  activity: ActivityInvoiceEvent;
}) {
  const { invoice } = activity;
  const lead = invoice.contact_id ? (
    <Link to={`/contacts/${invoice.contact_id}/show`}>
      {invoice.contact_name}
    </Link>
  ) : (
    <>{invoice.contact_name}</>
  );
  const amount = formatUsd(invoice.amount_cents ?? 0);
  return (
    <div className="p-0" data-testid="activity-invoice">
      <div className="flex flex-row gap-2 items-start w-full">
        <Receipt className="size-5 text-muted-foreground" />
        <span className="text-muted-foreground text-sm flex-grow">
          {invoice.event === "sent" && (
            <>
              {tx("Invoice sent to")} {lead} ({amount})
            </>
          )}
          {invoice.event === "paid" && (
            <>
              {lead} {tx("paid an invoice")} ({amount})
            </>
          )}{" "}
          <RelativeDate date={activity.date} />
        </span>
      </div>
    </div>
  );
}
