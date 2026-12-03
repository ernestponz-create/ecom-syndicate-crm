import { useGetIdentity } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { flagOn, type CallReportSettings } from "./callReportsFlag";

export const useCallReportSettings = () =>
  useQuery({
    queryKey: ["call_report_settings"],
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("call_report_settings")
        .select("enabled, outcomes_required_since, min_talk_seconds")
        .eq("id", 1)
        .maybeSingle();
      if (error) return null; // table missing or not readable: treat as OFF
      return data as CallReportSettings | null;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });

/** on: feature switched on; admin: signed-in user is a CRM admin (sales.administrator). */
export const useCallReports = () => {
  const { identity } = useGetIdentity();
  const { data } = useCallReportSettings();
  const on = flagOn(data);
  const admin = !!identity?.administrator;
  return {
    on,
    admin,
    showAdmin: on && admin,
    settings: data ?? null,
    identityId: identity?.id,
  };
};
