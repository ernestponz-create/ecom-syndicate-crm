import { useGetMany, useRecordContext } from "ra-core";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import { sortJourneyTags } from "./journeyTags";
import type { Contact, Tag } from "../types";

export const TagsList = ({ className }: { className?: string }) => {
  const record = useRecordContext<Contact>();
  const ids = record?.tags ?? [];
  const { data: tags } = useGetMany<Tag>(
    "tags",
    { ids },
    { enabled: ids.length > 0 },
  );
  if (!ids.length) return null;
  const sorted = sortJourneyTags(tags ?? []);
  if (!sorted.length) return null;
  return (
    <span className={cn("inline-flex flex-wrap gap-1", className)}>
      {sorted.map((tag) => (
        <Badge
          key={tag.id}
          style={{ backgroundColor: tag.color, border: 0 }}
          variant="outline"
          className="text-black font-normal"
        >
          {tag.name}
        </Badge>
      ))}
    </span>
  );
};
