import { useEffect, useMemo, useState } from "react";
import { useGetIdentity, useGetOne, useNotify } from "ra-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getSupabaseClient } from "../providers/supabase/supabase";
import type { Contact, Sale } from "../types";
import {
  functionError,
  useEmailMode,
  useEmailSettings,
  useEmailTemplates,
} from "./emailData";
import { mergeValues, missingFields, renderMerge } from "./emailMerge";

const ALL = "__all__";

export const firstEmail = (c?: Contact | null) =>
  (c?.email_jsonb ?? []).find((e) => (e?.email ?? "").trim())?.email?.trim() ??
  "";

export const EmailComposeDialog = ({
  open,
  onOpenChange,
  contact,
  initialTemplateId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  contact: Contact;
  initialTemplateId?: number | null;
}) => {
  const { identity } = useGetIdentity();
  const notify = useNotify();
  const qc = useQueryClient();
  const { data: templates } = useEmailTemplates();
  const { data: settings } = useEmailSettings();
  const { data: mode } = useEmailMode();
  const { data: sale } = useGetOne<Sale>(
    "sales",
    { id: identity?.id as any },
    { enabled: identity?.id != null },
  );
  const { data: meeting } = useQuery({
    queryKey: ["email_next_meeting", contact.id],
    enabled: open,
    queryFn: async () => {
      const { data } = await getSupabaseClient()
        .from("meetings")
        .select("start_time, invitee_timezone, meeting_url")
        .eq("contact_id", contact.id)
        .eq("status", "active")
        .gte("start_time", new Date().toISOString())
        .order("start_time", { ascending: true })
        .limit(1)
        .maybeSingle();
      return data ?? null;
    },
  });

  const [scenario, setScenario] = useState<string>(ALL);
  const [templateId, setTemplateId] = useState<string>("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const values = useMemo(
    () =>
      mergeValues(
        contact,
        {
          first_name: sale?.first_name,
          last_name: sale?.last_name,
          email: (sale as any)?.email,
        },
        settings?.booking_link ?? "",
        meeting,
      ),
    [contact, sale, settings, meeting],
  );

  const scenarios = useMemo(
    () => [...new Set((templates ?? []).map((t) => t.scenario))],
    [templates],
  );
  const shown = (templates ?? []).filter(
    (t) => scenario === ALL || t.scenario === scenario,
  );

  const pick = (id: string) => {
    setTemplateId(id);
    const t = templates?.find((x) => String(x.id) === id);
    if (!t) return;
    setSubject(renderMerge(t.subject, values));
    setBody(renderMerge(t.body, values));
  };

  // Reset when opened; preselect a suggested template.
  useEffect(() => {
    if (!open) return;
    setProblem(null);
    setBusy(false);
    const t = initialTemplateId
      ? templates?.find((x) => x.id === initialTemplateId)
      : undefined;
    if (t) {
      setScenario(t.scenario);
      setTemplateId(String(t.id));
      setSubject(renderMerge(t.subject, values));
      setBody(renderMerge(t.body, values));
    } else {
      setScenario(ALL);
      setTemplateId("");
      setSubject("");
      setBody("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTemplateId, templates]);

  // Fill fields that loaded late (rep, meeting) without wiping the rep's edits.
  useEffect(() => {
    if (!open) return;
    setSubject((s) => renderMerge(s, values));
    setBody((b) => renderMerge(b, values));
  }, [open, values]);

  const to = firstEmail(contact);
  const missing = [
    ...new Set([
      ...missingFields(subject, values),
      ...missingFields(body, values),
    ]),
  ];
  const name = [
    contact.first_name,
    contact.last_name === "-" ? "" : contact.last_name,
  ]
    .filter(Boolean)
    .join(" ");

  const send = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { data, error } = await getSupabaseClient().functions.invoke(
        "email-send",
        {
          body: {
            action: "send",
            contact_id: Number(contact.id),
            template_id: templateId ? Number(templateId) : null,
            subject,
            body,
          },
        },
      );
      if (error) return setProblem(await functionError(error));
      if (!data?.ok)
        return setProblem(data?.message ?? "Could not send the email");
      onOpenChange(false);
      qc.invalidateQueries();
      notify(
        data.status === "test"
          ? `Test mode: the email to ${data.to} was saved to the notes but NOT sent.`
          : `Email sent to ${data.to}.`,
        { type: data.status === "test" ? "info" : "success" },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent
        className="sm:max-w-2xl max-h-[92vh] overflow-y-auto"
        data-testid="email-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Email {name || to}
            {mode === "test" && (
              <Badge variant="outline" data-testid="email-test-mode">
                Test mode – not really sent
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            To <b>{to}</b>. Replies go to your email
            {(sale as any)?.email ? <> ({(sale as any).email})</> : null} and
            are added to this lead's notes.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>Scenario</Label>
              <Select
                value={scenario}
                onValueChange={(v) => {
                  setScenario(v);
                  const cur = templates?.find(
                    (x) => String(x.id) === templateId,
                  );
                  if (cur && v !== ALL && cur.scenario !== v) setTemplateId("");
                }}
              >
                <SelectTrigger className="w-full" data-testid="email-scenario">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All scenarios</SelectItem>
                  {scenarios.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Template</Label>
              <Select value={templateId} onValueChange={pick}>
                <SelectTrigger className="w-full" data-testid="email-template">
                  <SelectValue placeholder="Pick a template" />
                </SelectTrigger>
                <SelectContent>
                  {shown.map((t) => (
                    <SelectItem key={t.id} value={String(t.id)}>
                      {t.name}
                      {scenario === ALL ? (
                        <span className="text-muted-foreground">
                          {" "}
                          · {t.scenario}
                        </span>
                      ) : null}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email-subject">Subject</Label>
            <Input
              id="email-subject"
              data-testid="email-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Pick a template or type a subject"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email-body">Message</Label>
            <Textarea
              id="email-body"
              data-testid="email-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={12}
              className="font-sans"
            />
          </div>
          {missing.length > 0 && (
            <div
              className="text-sm text-amber-700 dark:text-amber-400"
              data-testid="email-missing"
            >
              Fill in or remove: {missing.map((m) => `{{${m}}}`).join(", ")}
              {missing.includes("meeting_time") ||
              missing.includes("meeting_link")
                ? " (this lead has no upcoming meeting)"
                : ""}
            </div>
          )}
          {problem && (
            <div
              className="text-sm text-destructive"
              data-testid="email-problem"
            >
              {problem}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            onClick={send}
            disabled={
              busy ||
              !to ||
              !subject.trim() ||
              !body.trim() ||
              missing.length > 0
            }
            data-testid="email-send"
          >
            <Send className="size-4" />
            {busy ? "Sending..." : mode === "test" ? "Send (test)" : "Send"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
