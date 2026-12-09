import { useRecordContext } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { PhoneCall } from "lucide-react";
import { getSupabaseClient } from "../providers/supabase/supabase";
import type { Contact } from "../types";

/** A lead that came from a form: Meta lead form or website form (quiz, short form). Purchased lists have neither. */
const isFormFilledLead = (
  leadSource?: string | null,
  submittedAt?: string | null,
) => !!leadSource || !!submittedAt;

type Rules = { title: string; body: string };

/** Lead page: the outbound calling rules for form-filled leads (text kept in public.calling_rules, admins edit). */
export const ContactCallingRules = () => {
  const record = useRecordContext<Contact>();
  // The lead page record (contacts_summary) has lead_source but not submitted_at, so read it for older website-form leads.
  const { data: submittedAt } = useQuery({
    queryKey: ["contact_submitted_at", record?.id],
    enabled: record?.id != null && !record?.lead_source,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("contacts_app")
        .select("submitted_at")
        .eq("id", record!.id)
        .maybeSingle();
      if (error) throw error;
      return (data?.submitted_at as string | null) ?? null;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const show = isFormFilledLead(record?.lead_source, submittedAt);
  const { data } = useQuery({
    queryKey: ["calling_rules"],
    enabled: show,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("calling_rules")
        .select("title, body")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return data as Rules | null;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (!show || !data) return null;
  const lines = data.body.split("\n").filter((l) => l.trim());
  return (
    <div
      className="flex flex-col gap-1 rounded-md border border-sky-300 bg-sky-50 p-2 text-sm text-sky-950 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-50"
      data-testid="calling-rules"
    >
      <div className="flex items-center gap-1 font-medium">
        <PhoneCall className="size-4 shrink-0" />
        {data.title}
      </div>
      {lines.map((l, i) =>
        l.startsWith("- ") ? (
          <div key={i} className="ml-5 flex gap-1 text-xs">
            <span aria-hidden>•</span>
            <span>{l.slice(2)}</span>
          </div>
        ) : (
          <div key={i} className="text-xs">
            {l}
          </div>
        ),
      )}
    </div>
  );
};
