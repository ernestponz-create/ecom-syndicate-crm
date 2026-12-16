import { useGetList } from "ra-core";
import { ToggleFilterButton } from "@/components/admin/toggle-filter-button";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const useUnassignedCount = () => {
  const { total } = useGetList(
    "contacts",
    {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "id", order: "ASC" },
      filter: { "sales_id@is": null },
    },
    { refetchInterval: 30_000 },
  );
  return total ?? 0;
};

/** Contacts list filter: leads nobody owns yet. */
export const UnassignedFilterButton = ({
  size,
}: {
  size?: "default" | "sm" | "lg" | "icon" | null;
}) => {
  const n = useUnassignedCount();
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
