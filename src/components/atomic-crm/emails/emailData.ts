import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { CALL_DISPOSITIONS } from "../notes/quickNotes";

export type EmailTemplate = {
  id: number;
  name: string;
  scenario: string;
  subject: string;
  body: string;
  active: boolean;
  sort_order: number;
  updated_at?: string;
};
export type EmailSettings = {
  id: number;
  from_name: string;
  from_email: string;
  reply_domain: string | null;
  booking_link: string;
};
export type EmailSent = {
  id: number;
  contact_id: number;
  template_name: string | null;
  scenario: string | null;
  sales_id: number | null;
  to_email: string;
  subject: string;
  body: string;
  status: "sending" | "sent" | "test" | "failed";
  error: string | null;
  created_at: string;
};
export type EmailReply = {
  id: number;
  email_sent_id: number | null;
  contact_id: number | null;
  from_email: string;
  from_name: string | null;
  subject: string | null;
  text_body: string | null;
  is_test: boolean;
  received_at: string;
};

/** Call results that never get an email. */
export const NO_EMAIL_SCENARIOS = [
  "Wrong number",
  "Number not in service",
  "Do not call",
];

/** Scenarios an admin can pick for a template (Quick note call results + extra email-only ones). */
export const EMAIL_SCENARIOS: string[] = [
  ...CALL_DISPOSITIONS.filter((d) => !NO_EMAIL_SCENARIOS.includes(d)),
  "Meeting reminder",
  "Follow-up",
  "Other",
];

export const EMAIL_KEYS = {
  templates: ["email_templates"],
  settings: ["email_settings"],
  mode: ["email_mode"],
  thread: (contactId: number) => ["email_thread", contactId],
};

export const useEmailTemplates = (includeInactive = false) =>
  useQuery({
    queryKey: [...EMAIL_KEYS.templates, includeInactive],
    queryFn: async () => {
      let q = getSupabaseClient()
        .from("email_templates")
        .select("*")
        .order("sort_order")
        .order("name");
      if (!includeInactive) q = q.eq("active", true);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as EmailTemplate[];
    },
    staleTime: 60_000,
  });

export const useEmailSettings = () =>
  useQuery({
    queryKey: EMAIL_KEYS.settings,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("email_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return data as EmailSettings | null;
    },
    staleTime: 60_000,
  });

/** "test" until the RESEND_API_KEY secret is set on the email-send function. */
export const useEmailMode = () =>
  useQuery({
    queryKey: EMAIL_KEYS.mode,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "email-send",
        { body: { action: "status" } },
      );
      if (error || !data?.ok) return "unknown" as const;
      return data.mode as "live" | "test";
    },
    staleTime: 5 * 60_000,
    retry: false,
  });

export const useEmailThread = (contactId?: number) =>
  useQuery({
    queryKey: EMAIL_KEYS.thread(contactId ?? 0),
    enabled: contactId != null,
    refetchInterval: 60_000,
    queryFn: async () => {
      const db = getSupabaseClient();
      const [sent, replies] = await Promise.all([
        db
          .from("emails_sent")
          .select("*")
          .eq("contact_id", contactId!)
          .order("created_at", { ascending: false })
          .limit(20),
        db
          .from("email_replies")
          .select("*")
          .eq("contact_id", contactId!)
          .order("received_at", { ascending: true })
          .limit(50),
      ]);
      if (sent.error) throw sent.error;
      if (replies.error) throw replies.error;
      return {
        sent: (sent.data ?? []) as EmailSent[],
        replies: (replies.data ?? []) as EmailReply[],
      };
    },
  });

// supabase-js hides the function's JSON body in error.context; read the plain message from it.
export async function functionError(error: any): Promise<string> {
  try {
    const body = await error?.context?.json?.();
    if (body?.message) return body.message;
  } catch {
    /* fall through */
  }
  return "Something went wrong. Please try again.";
}

export const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
