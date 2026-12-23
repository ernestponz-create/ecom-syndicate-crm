import {
  useGetIdentity,
  useGetList,
  useNotify,
  useRecordContext,
  useUpdate,
} from "ra-core";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { isAssignedOnlyIdentity } from "../misc/isAssignedOnly";
import type { Contact, Sale } from "../types";
import { ClaimLeadButton } from "../leadFixes/ClaimLeadButton";

import { tx } from "@/components/atomic-crm/i18n/tx";

const NONE_VALUE = "__none__";

const saleName = (sale: Sale) =>
  `${sale.first_name} ${sale.last_name ?? ""}`.trim();

/**
 * Sales agent dropdown for a lead (contact). Any signed-in salesperson can
 * pick themselves or a colleague; the change saves immediately to sales_id.
 */
export const ContactAssigneeSelector = ({
  label = "Sales agent",
  showLabel = false,
}: {
  label?: string;
  showLabel?: boolean;
}) => {
  const record = useRecordContext<Contact>();
  const { identity } = useGetIdentity();
  const [update, { isPending: isSaving }] = useUpdate<Contact>();
  const notify = useNotify();
  const { data: sales } = useGetList<Sale>("sales", {
    pagination: { page: 1, perPage: 100 },
    sort: { field: "first_name", order: "ASC" },
    filter: { "disabled@neq": true },
  });

  if (!record) return null;

  const current = record.sales_id != null ? String(record.sales_id) : "";

  const assign = (value: string) => {
    const nextId = value === NONE_VALUE || value === "" ? null : Number(value);
    if (nextId === (record.sales_id ?? null)) return;
    update(
      "contacts",
      {
        id: record.id,
        data: { sales_id: nextId } as Partial<Contact>,
        previousData: record,
      },
      {
        mutationMode: "pessimistic",
        onSuccess: () => {
          const who = sales?.find((s) => s.id === nextId);
          notify(who ? `Assigned to ${saleName(who)}` : "Unassigned", {
            type: "success",
          });
        },
        onError: (error: any) => {
          notify(
            typeof error === "string"
              ? error
              : error?.message || "ra.notification.http_error",
            { type: "error" },
          );
        },
      },
    );
  };

  const isMine = identity?.id != null && record.sales_id === identity.id;
  const assignedOnly = isAssignedOnlyIdentity(identity);

  return (
    <div className="flex flex-col gap-2">
      {showLabel ? (
        <label className="text-sm font-medium leading-none">{tx(label)}</label>
      ) : null}
      <Select
        value={current || NONE_VALUE}
        onValueChange={assign}
        disabled={isSaving}
      >
        <SelectTrigger className="w-full" aria-label={tx(label)}>
          <SelectValue placeholder={tx("Unassigned")} />
        </SelectTrigger>
        <SelectContent>
          {/* Assigned Only cannot release a lead back to Unassigned (RLS with check). */}
          {!assignedOnly ? (
            <SelectItem value={NONE_VALUE}>{tx("Unassigned")}</SelectItem>
          ) : null}
          {(sales ?? []).map((sale) => (
            <SelectItem key={sale.id} value={String(sale.id)}>
              {saleName(sale)}
              {sale.id === identity?.id ? " (me)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!assignedOnly &&
      !isMine &&
      identity?.id != null &&
      record.sales_id == null ? (
        <ClaimLeadButton
          contactId={record.id}
          contactName={`${record.first_name} ${record.last_name && record.last_name !== "-" ? record.last_name : ""}`.trim()}
          variant="outline"
          className="self-start"
        />
      ) : null}
      {!isMine && identity?.id != null && record.sales_id != null ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          disabled={isSaving}
          onClick={() => assign(String(identity.id))}
        >
          {tx("Assign to me")}
        </Button>
      ) : null}
    </div>
  );
};
