import { Link } from "react-router";
import { FileSignature } from "lucide-react";
import { RelativeDate } from "../misc/RelativeDate";
import type { ActivityContractEvent } from "../types";

import { tx } from "@/components/atomic-crm/i18n/tx";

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
              {tx("Contract sent for")} {lead} ({contract.detail})
            </>
          )}
          {contract.event === "provider_signed" && (
            <>
              {tx("Gavriel signed the contract for")} {lead}
            </>
          )}
          {contract.event === "lead_signed" && (
            <>
              {lead} {tx("signed the contract")}
            </>
          )}
          {contract.event === "completed" && (
            <>
              {tx("Contract for")} {lead} {tx("is fully signed")}
            </>
          )}
          {contract.event === "declined" && (
            <>
              {tx("Contract for")} {lead} {tx("was declined.")}{" "}
              {contract.detail}
            </>
          )}
          {contract.event === "expired" && (
            <>
              {tx("Contract for")} {lead} {tx("expired before everyone signed")}
            </>
          )}
          {contract.event === "failed" && (
            <>
              {tx("Contract for")} {lead} {tx("could not be sent.")}{" "}
              {contract.detail}
            </>
          )}{" "}
          <RelativeDate date={activity.date} />
        </span>
      </div>
    </div>
  );
}
