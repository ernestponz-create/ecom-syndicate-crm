import { Link } from "react-router";
import { UserPlus } from "lucide-react";
import { RelativeDate } from "../misc/RelativeDate";
import { useGetSalesName } from "../sales/useGetSalesName";
import type { ActivityLeadClaimed } from "../types";

import { tx } from "@/components/atomic-crm/i18n/tx";

/** "Carly claimed X" / "Gavriel assigned X to Carly" / "Ido tried to claim X, Carly already had it". */
export function ActivityLogLeadClaimed({
  activity,
}: {
  activity: ActivityLeadClaimed;
}) {
  const { leadClaim } = activity;
  const actor = useGetSalesName(leadClaim.actor_id ?? undefined, {
    enabled: leadClaim.actor_id != null,
  });
  const owner = useGetSalesName(leadClaim.owner_id ?? undefined, {
    enabled: leadClaim.owner_id != null,
  });
  const lead = (
    <Link to={`/contacts/${leadClaim.contact_id}/show`}>
      {leadClaim.contact_name}
    </Link>
  );
  return (
    <div className="p-0" data-testid="activity-lead-claimed">
      <div className="flex flex-row gap-2 items-start w-full">
        <UserPlus className="size-5 text-muted-foreground" />
        <span className="text-muted-foreground text-sm flex-grow">
          {leadClaim.outcome === "claimed" && (
            <>
              {actor || tx("A rep")} {tx("claimed")} {lead}
            </>
          )}
          {leadClaim.outcome === "assigned" && (
            <>
              {actor || tx("Someone")} {tx("assigned")} {lead} {tx("to")}{" "}
              {owner || tx("a rep")}
            </>
          )}
          {leadClaim.outcome === "lost_race" && (
            <>
              {actor || tx("A rep")} {tx("tried to claim")} {lead}
              {tx(", but")} {owner || tx("a colleague")} {tx("already had it")}
            </>
          )}
          {leadClaim.outcome === "block_cleared" && (
            <>
              {actor || tx("An admin")} {tx("assigned")} {lead} {tx("to")}{" "}
              {owner || tx("a rep")}
              {tx(", so")} {owner || tx("the rep")} {tx("can claim it again")}
            </>
          )}
          {leadClaim.outcome === "expired" && (
            <>
              {owner || tx("A rep")} {tx("did not log a contact attempt on")}{" "}
              {lead} {tx("within 60 minutes, so the lead is unassigned again")}
            </>
          )}{" "}
          <RelativeDate date={activity.date} />
        </span>
      </div>
    </div>
  );
}
