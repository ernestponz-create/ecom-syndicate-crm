// Next step after "Next steps confirmed" (Gavriel, 2026-12-16). Reads the database function
// contact_next_step_status, which computes the lead's current next step and whether it needs an urgent follow-up
// (no logged call or PBX call from 15 min before to 60 min after the next-step time, checked once 60 min have passed).
import { useQuery } from "@tanstack/react-query";
import type { Identifier } from "ra-core";
import { getSupabaseClient } from "../providers/supabase/supabase";

import { dateLocale } from "@/components/atomic-crm/i18n/tx";
export type NextStepStatus = {
  has_next_steps: boolean;
  confirmed_at: string | null;
  next_step_at: string | null;
  urgent_follow_up: boolean;
};

export const useNextStepStatus = (contactId: Identifier | undefined) =>
  useQuery({
    queryKey: ["next_step_status", contactId],
    enabled: contactId != null,
    queryFn: async (): Promise<NextStepStatus | null> => {
      const { data, error } = await getSupabaseClient().rpc(
        "contact_next_step_status",
        { p_contact_id: contactId },
      );
      if (error) throw error;
      return (data as NextStepStatus | null) ?? null;
    },
    staleTime: 60_000,
    retry: false,
  });

/** "Dec 16, 10:00 AM ET" */
export const fmtNextStep = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale(), {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }) + " ET";
