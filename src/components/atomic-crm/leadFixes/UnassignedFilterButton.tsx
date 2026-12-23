import { useGetIdentity, useGetList } from "ra-core";
import { ToggleFilterButton } from "@/components/admin/toggle-filter-button";
import { isAssignedOnlyIdentity } from "../misc/isAssignedOnly";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const useUnassignedCount = () => {
  const { identity } = useGetIdentity();
  const assignedOnly = isAssignedOnlyIdentity(identity);
  const { total } = useGetList(
    "contacts",
    {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "id", order: "ASC" },
      filter: { "sales_id@is": null },
    },
    { refetchInterval: 30_000, enabled: !assignedOnly },
  );
  return assignedOnly ? 0 : (total ?? 0);
};

/** Contacts list filter: leads nobody owns yet. */
export const UnassignedFilterButton = ({
  size,
}: {
  size?: "default" | "sm" | "lg" | "icon" | null;
}) => {
  const { identity } = useGetIdentity();
  const n = useUnassignedCount();
  if (isAssignedOnlyIdentity(identity)) return null;
  return (
    <ToggleFilterButton
      className="w-auto md:w-full max-w-full justify-between h-10 md:h-8 font-semibold"
      label={
        <span data-testid="unassigned-filter">
          {tx("Unassigned")}
          {n > 0 ? ` (${n})` : ""}
        </span>
      }
      size={size}
      value={{ "sales_id@is": "null" }}
    />
  );
};
