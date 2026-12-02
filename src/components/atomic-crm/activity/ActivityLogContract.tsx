import { Link } from "react-router";
import { FileSignature } from "lucide-react";
import { RelativeDate } from "../misc/RelativeDate";
import type { ActivityContractEvent } from "../types";

/** "Contract sent to X", "Gavriel signed X's contract", "X signed the contract" ... */
export function ActivityLogContract({
  activity,
}: {
  activity: ActivityContractEvent;
}) {
  const { contract } = activity;
  const lead = contract.contact_id ? (
    <Link to={`/contacts/${contract.contact_id}/show`}>
      {contract.contact_name}
    </Link>
  ) : (
    <>{contract.contact_name}</>
  );
  return (
    <div className="p-0" data-testid="activity-contract">
      <div className="flex flex-row gap-2 items-start w-full">
        <FileSignature className="size-5 text-muted-foreground" />
        <span className="text-muted-foreground text-sm flex-grow">
          {contract.event === "sent" && (
            <>
              Contract sent for {lead} ({contract.detail})
            </>
          )}
          {contract.event === "provider_signed" && (
            <>Gavriel signed the contract for {lead}</>
          )}
          {contract.event === "lead_signed" && <>{lead} signed the contract</>}
          {contract.event === "completed" && (
            <>Contract for {lead} is fully signed</>
          )}
          {contract.event === "declined" && (
            <>
              Contract for {lead} was declined. {contract.detail}
            </>
          )}
          {contract.event === "expired" && (
            <>Contract for {lead} expired before everyone signed</>
          )}
          {contract.event === "failed" && (
            <>
              Contract for {lead} could not be sent. {contract.detail}
            </>
          )}{" "}
          <RelativeDate date={activity.date} />
        </span>
      </div>
    </div>
  );
}
