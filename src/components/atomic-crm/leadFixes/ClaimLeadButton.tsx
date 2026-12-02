import { useState } from "react";
import { useNotify, useRefresh } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import type { Identifier } from "ra-core";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getSupabaseClient } from "../providers/supabase/supabase";

type ClaimResult = {
  ok: boolean;
  reason?:
    | "not_allowed"
    | "not_found"
    | "already_yours"
    | "already_claimed"
    | "blocked";
  owner_name?: string;
  claimed_at?: string | null;
};

const fmt = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : "";

/**
 * "Assign to me" for an UNASSIGNED lead: confirm, then claim_lead() in the database.
 * First to claim wins; the second rep gets a clear "too late" message.
 * Keep this button OUTSIDE any <Link> (its dialog is a portal and React events bubble through it).
 */
export const ClaimLeadButton = ({
  contactId,
  contactName,
  label = "Assign to me",
  size = "sm",
  variant = "default",
  className,
}: {
  contactId: Identifier;
  contactName: string;
  label?: string;
  size?: "sm" | "default" | "lg";
  variant?: "default" | "outline";
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState<ClaimResult | null>(null);
  const notify = useNotify();
  const refresh = useRefresh();
  const queryClient = useQueryClient();

  const close = () => {
    const wasLost = lost != null;
    setOpen(false);
    setLost(null);
    // The card leaves the Unassigned list only after the rep has read the "too late" message.
    if (wasLost) {
      queryClient.invalidateQueries();
      refresh();
    }
  };

  const claim = async () => {
    setBusy(true);
    try {
      const { data, error } = await getSupabaseClient().rpc("claim_lead", {
        p_contact_id: Number(contactId),
      });
      if (error) throw error;
      const res = data as ClaimResult;
      if (res.ok) {
        queryClient.invalidateQueries();
        close();
        notify(`${contactName} is now yours. Call them now.`, {
          type: "success",
        });
        refresh();
      } else if (res.reason === "already_yours") {
        queryClient.invalidateQueries();
        close();
        notify("This lead is already yours.");
      } else if (res.reason === "blocked") {
        close();
        notify(
          "You already had this lead and did not log a contact attempt in time, so you cannot claim it again.",
        );
        refresh();
      } else {
        setLost(res);
      }
    } catch (e) {
      notify(`Could not assign the lead: ${(e as Error)?.message ?? e}`, {
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        size={size}
        variant={variant}
        className={className}
        data-testid="claim-lead"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <UserPlus className="size-4" />
        {label}
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && close()}>
          <DialogContent
            data-testid={lost ? "claim-lost-dialog" : "claim-confirm-dialog"}
            onClick={(e) => e.stopPropagation()}
          >
            {lost ? (
              <>
                <DialogHeader>
                  <DialogTitle>
                    Too late: {lost.owner_name || "a colleague"} just took this
                    lead
                  </DialogTitle>
                  <DialogDescription>
                    {lost.reason === "not_found"
                      ? "This lead no longer exists."
                      : `${contactName} was assigned to ${lost.owner_name || "a colleague"}${
                          lost.claimed_at ? ` at ${fmt(lost.claimed_at)}` : ""
                        }. It is not yours, so don't call it. Pick another unassigned lead.`}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button onClick={close} data-testid="claim-lost-ok">
                    OK
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <>
                <DialogHeader>
                  <DialogTitle>Assign {contactName} to you?</DialogTitle>
                  <DialogDescription>
                    You become the owner and must call them. The lead disappears
                    from the other reps' Unassigned list and alerts. If someone
                    else claims it first, you will be told.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter className="gap-2">
                  <Button
                    variant="outline"
                    onClick={close}
                    data-testid="claim-cancel"
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={claim}
                    disabled={busy}
                    data-testid="claim-confirm"
                  >
                    Yes, assign to me
                  </Button>
                </DialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
};
