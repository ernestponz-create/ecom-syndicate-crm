import { useListContext } from "ra-core";
import { Button } from "@/components/ui/button";
import { UserPlus } from "lucide-react";
import { useUnassignedCount } from "./UnassignedFilterButton";

/** Top of the contacts list: how many leads nobody owns yet, one click to see them. */
export const UnassignedBanner = () => {
  const n = useUnassignedCount();
  const { filterValues, setFilters } = useListContext();
  const active = Object.prototype.hasOwnProperty.call(
    filterValues ?? {},
    "sales_id@is",
  );
  if (n === 0 && !active) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
      data-testid="unassigned-banner"
    >
      <UserPlus className="size-4 shrink-0" />
      <span className="flex-1">
        <strong>{n}</strong> unassigned lead{n === 1 ? "" : "s"} waiting. The
        first rep to press "Assign to me" gets the lead.
      </span>
      {active ? (
        <Button size="sm" variant="outline" onClick={() => setFilters({}, {})}>
          Show all leads
        </Button>
      ) : (
        <Button
          size="sm"
          onClick={() => setFilters({ "sales_id@is": "null" }, {})}
          data-testid="show-unassigned"
        >
          Show unassigned
        </Button>
      )}
    </div>
  );
};
