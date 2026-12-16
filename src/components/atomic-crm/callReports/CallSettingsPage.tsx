import { useState } from "react";
import { useGetList, useNotify } from "ra-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import type { Sale } from "../types";
import { useCallReports } from "./useCallReports";

import { tx, dateLocale } from "@/components/atomic-crm/i18n/tx";

type Assignment = {
  id: number;
  extension: string;
  sales_id: number;
  label: string | null;
  valid_from: string;
  valid_to: string | null;
  note: string | null;
};

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString(dateLocale(), {
        timeZone: "America/New_York",
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "now";

/** Admin page: which person uses which phone extension, with dates (so old calls stay credited right). */
export const CallSettingsPage = () => {
  const { showAdmin, on, admin, settings } = useCallReports();
  const notify = useNotify();
  const qc = useQueryClient();
  const { data: sales } = useGetList<Sale>("sales", {
    pagination: { page: 1, perPage: 100 },
    sort: { field: "first_name", order: "ASC" },
  });
  const list = useQuery({
    queryKey: ["extension_assignments"],
    enabled: showAdmin,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("extension_assignments")
        .select("*")
        .order("extension")
        .order("valid_from", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Assignment[];
    },
  });
  const [ext, setExt] = useState("");
  const [who, setWho] = useState("");
  const [label, setLabel] = useState("");
  const [from, setFrom] = useState(() =>
    new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }),
  );
  const [busy, setBusy] = useState(false);

  if (!on || !admin) return <Navigate to="/" replace />;
  const name = (id: number) => {
    const s = sales?.find((x) => x.id === id);
    return s ? `${s.first_name} ${s.last_name}` : `#${id}`;
  };

  const reload = () =>
    qc.invalidateQueries({ queryKey: ["extension_assignments"] });

  const add = async () => {
    if (!/^\d{2,6}$/.test(ext) || !who)
      return notify(tx("Extension and person are required"), {
        type: "warning",
      });
    setBusy(true);
    const db = getSupabaseClient();
    const start = new Date(`${from}T00:00:00`).toISOString();
    // End the extension's current assignment the moment the new one starts.
    const cur = list.data?.find((a) => a.extension === ext && !a.valid_to);
    if (cur) {
      const { error } = await db
        .from("extension_assignments")
        .update({ valid_to: start })
        .eq("id", cur.id);
      if (error) {
        setBusy(false);
        return notify(error.message, { type: "error" });
      }
    }
    const { error } = await db.from("extension_assignments").insert({
      extension: ext,
      sales_id: Number(who),
      label: label || null,
      valid_from: start,
    });
    setBusy(false);
    if (error) return notify(error.message, { type: "error" });
    notify(
      tx("Extension %{0} now belongs to %{1}", {
        "0": ext,
        "1": name(Number(who)),
      }),
      {
        type: "success",
      },
    );
    setExt("");
    setWho("");
    setLabel("");
    reload();
  };

  const end = async (a: Assignment) => {
    const { error } = await getSupabaseClient()
      .from("extension_assignments")
      .update({ valid_to: new Date().toISOString() })
      .eq("id", a.id);
    if (error) return notify(error.message, { type: "error" });
    reload();
  };

  return (
    <div className="space-y-4 py-2 max-w-3xl" data-testid="call-settings">
      <h1 className="text-2xl font-semibold">{tx("Phone extensions")}</h1>
      <p className="text-sm text-muted-foreground">
        {tx(
          "Admins only. Calls are credited to whoever held the extension on the day of the call. Call reports are",
        )}{" "}
        {settings?.enabled ? tx("ON") : tx("OFF (not live)")}.
      </p>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {tx("Who uses which extension")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Extension")}</TableHead>
                <TableHead>{tx("Person")}</TableHead>
                <TableHead>{tx("Label")}</TableHead>
                <TableHead>{tx("From")}</TableHead>
                <TableHead>{tx("To")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(list.data ?? []).map((a) => (
                <TableRow
                  key={a.id}
                  className={a.valid_to ? "text-muted-foreground" : ""}
                >
                  <TableCell className="font-medium">{a.extension}</TableCell>
                  <TableCell>{name(a.sales_id)}</TableCell>
                  <TableCell>{a.label}</TableCell>
                  <TableCell>{day(a.valid_from)}</TableCell>
                  <TableCell>{day(a.valid_to)}</TableCell>
                  <TableCell className="text-end">
                    {!a.valid_to && (
                      <Button size="sm" variant="ghost" onClick={() => end(a)}>
                        {tx("End today")}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {tx("Give an extension to someone")}
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
          <div className="space-y-1">
            <Label htmlFor="ea-ext">{tx("Extension")}</Label>
            <Input
              id="ea-ext"
              value={ext}
              onChange={(e) => setExt(e.target.value.trim())}
              placeholder="104"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ea-who">{tx("Person")}</Label>
            <select
              id="ea-who"
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={who}
              onChange={(e) => setWho(e.target.value)}
            >
              <option value="">{tx("Choose…")}</option>
              {(sales ?? [])
                .filter((s) => !s.disabled)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.first_name} {s.last_name}
                  </option>
                ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ea-label">{tx("Label")}</Label>
            <Input
              id="ea-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={tx("Sales 4")}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ea-from">{tx("From")}</Label>
            <Input
              id="ea-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <Button onClick={add} disabled={busy}>
            {tx("Save")}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
};
CallSettingsPage.path = "/call-settings";
