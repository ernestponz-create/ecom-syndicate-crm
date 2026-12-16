import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { CALL_DISPOSITIONS } from "./quickNotes";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const QuickNotesDropdown = ({
  onSelect,
}: {
  onSelect: (text: string) => void;
}) => {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline">
          {tx("Quick notes")}
          <ChevronDownIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-64">
        {CALL_DISPOSITIONS.map((text) => (
          <DropdownMenuItem
            key={text}
            onSelect={() => {
              onSelect(text);
            }}
          >
            {text}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
