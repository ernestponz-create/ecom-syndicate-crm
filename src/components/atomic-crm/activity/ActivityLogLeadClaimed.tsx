import { Link } from "react-router";
import { UserPlus } from "lucide-react";
import { RelativeDate } from "../misc/RelativeDate";
import { useGetSalesName } from "../sales/useGetSalesName";
import type { ActivityLeadClaimed } from "../types";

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
              {actor || "A rep"} claimed {lead}
            </>
          )}
          {leadClaim.outcome === "assigned" && (
            <>
              {actor || "Someone"} assigned {lead} to {owner || "a rep"}
            </>
          )}
          {leadClaim.outcome === "lost_race" && (
            <>
              {actor || "A rep"} tried to claim {lead}, but{" "}
              {owner || "a colleague"} already had it
            </>
          )}
          {leadClaim.outcome === "block_cleared" && (
            <>
              {actor || "An admin"} assigned {lead} to {owner || "a rep"}, so{" "}
              {owner || "the rep"} can claim it again
            </>
          )}
          {leadClaim.outcome === "expired" && (
            <>
              {owner || "A rep"} did not log a contact attempt on {lead} within
              60 minutes, so the lead is unassigned again
            </>
          )}{" "}
          <RelativeDate date={activity.date} />
        </span>
      </div>
    </div>
  );
}
