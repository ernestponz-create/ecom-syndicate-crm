import { useState } from "react";
import { useGetIdentity, useGetList, useGetOne, useNotify } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { dollarsToCents, formatUsd } from "./invoiceFormat";

import { tx, formatDateTime } from "@/components/atomic-crm/i18n/tx";

type HistoryRow = {
  id: number;
  old_cents: number;
  new_cents: number;
  changed_by_sales_id: number | null;
  changed_at: string;
};

/** Admin page: the maximum total that can be invoiced on one client contract. */
export const InvoiceSettingsPage = () => {
  const { identity } = useGetIdentity();
  const notify = useNotify();
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: settings } = useGetOne<{ id: number; max_total_cents: number }>(
    "invoice_settings",
    { id: 1 },
    { retry: false },
  );
  const { data: history } = useGetList<HistoryRow>(
    "invoice_settings_history",
    {
      pagination: { page: 1, perPage: 50 },
      sort: { field: "changed_at", order: "DESC" },
    },
    { retry: false },
  );

  if (identity && !identity.administrator) return <Navigate to="/" replace />;

  const save = async () => {
    const cents = dollarsToCents(value);
    if (!cents) return;
    setBusy(true);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "airwallex-invoice",
        { body: { action: "set_price", max_total_cents: cents } },
      );
      if (error || !data?.ok) {
        notify(tx("Could not save the price"), { type: "warning" });
        return;
      }
      setValue("");
      qc.invalidateQueries();
      notify(tx("Price saved"), { type: "success" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto mt-6 px-4" data-testid="invoice-settings">
      <Card>
        <CardHeader>
          <CardTitle>{tx("Invoice price")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {tx(
              "Maximum total that can be invoiced on one client contract. A price change applies only to contracts that have not started.",
            )}
          </p>
          <div>
            {tx("Current price")}{" "}
            <b>{formatUsd(settings?.max_total_cents ?? 1_000_000)}</b>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invoice-price">{tx("New price (USD)")}</Label>
            <div className="flex gap-2">
              <Input
                id="invoice-price"
                data-testid="invoice-price"
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              <Button
                type="button"
                disabled={busy || !dollarsToCents(value)}
                onClick={save}
                data-testid="invoice-price-save"
              >
                {tx("Save")}
              </Button>
            </div>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("When")}</TableHead>
                <TableHead>{tx("Old")}</TableHead>
                <TableHead>{tx("New")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(history ?? []).map((h) => (
                <TableRow key={h.id}>
                  <TableCell>
                    {formatDateTime(new Date(h.changed_at), {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </TableCell>
                  <TableCell>{formatUsd(h.old_cents)}</TableCell>
                  <TableCell>{formatUsd(h.new_cents)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

InvoiceSettingsPage.path = "/invoice-settings";
