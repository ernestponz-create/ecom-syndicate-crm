import { useEffect, useState } from "react";
import { useGetIdentity, useNotify } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { Pencil, Plus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getSupabaseClient } from "../providers/supabase/supabase";
import {
  EMAIL_KEYS,
  EMAIL_SCENARIOS,
  useEmailMode,
  useEmailSettings,
  useEmailTemplates,
  type EmailTemplate,
} from "./emailData";
import { MERGE_FIELDS } from "./emailMerge";

type Draft = Omit<EmailTemplate, "id"> & { id?: number };
const blank = (): Draft => ({
  name: "",
  scenario: "Follow-up",
  subject: "",
  body: "Hi {{first_name}},\n\n\n\nThanks,\n{{rep_name}}\nThe Ecom Syndicate",
  active: true,
  sort_order: 200,
});

/** Admin page: email templates reps pick on a lead page, and the sending settings. */
export const EmailTemplatesPage = () => {
  const { identity, isPending } = useGetIdentity();
  const notify = useNotify();
  const qc = useQueryClient();
  const { data: templates } = useEmailTemplates(true);
  const { data: settings } = useEmailSettings();
  const { data: mode } = useEmailMode();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [s, setS] = useState({
    from_name: "",
    from_email: "",
    reply_domain: "",
    booking_link: "",
  });

  useEffect(() => {
    if (settings)
      setS({
        from_name: settings.from_name,
        from_email: settings.from_email,
        reply_domain: settings.reply_domain ?? "",
        booking_link: settings.booking_link,
      });
  }, [settings]);

  if (isPending) return null;
  if (!identity?.administrator) return <Navigate to="/" replace />;

  const reload = () => qc.invalidateQueries({ queryKey: EMAIL_KEYS.templates });
  const db = getSupabaseClient();

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim() || !draft.subject.trim() || !draft.body.trim())
      return notify("Name, subject and message are required", {
        type: "warning",
      });
    if (/\$\s?10[,.]?000|\$10k|10k/i.test(draft.subject + " " + draft.body))
      return notify("Templates must not mention the price", {
        type: "warning",
      });
    setBusy(true);
    const row = {
      name: draft.name.trim(),
      scenario: draft.scenario,
      subject: draft.subject.trim(),
      body: draft.body,
      active: draft.active,
      sort_order: Number(draft.sort_order) || 0,
      updated_at: new Date().toISOString(),
    };
    const { error } = draft.id
      ? await db.from("email_templates").update(row).eq("id", draft.id)
      : await db.from("email_templates").insert(row);
    setBusy(false);
    if (error) return notify(error.message, { type: "error" });
    notify(draft.id ? "Template saved" : "Template added", { type: "success" });
    setDraft(null);
    reload();
  };

  const toggle = async (t: EmailTemplate, active: boolean) => {
    const { error } = await db
      .from("email_templates")
      .update({ active, updated_at: new Date().toISOString() })
      .eq("id", t.id);
    if (error) return notify(error.message, { type: "error" });
    notify(
      active ? `"${t.name}" is on` : `"${t.name}" is off (hidden from reps)`,
      { type: "info" },
    );
    reload();
  };

  const saveSettings = async () => {
    const { error } = await db
      .from("email_settings")
      .update({
        from_name: s.from_name.trim(),
        from_email: s.from_email.trim(),
        reply_domain: s.reply_domain.trim() || null,
        booking_link: s.booking_link.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);
    if (error) return notify(error.message, { type: "error" });
    notify("Email settings saved", { type: "success" });
    qc.invalidateQueries({ queryKey: EMAIL_KEYS.settings });
  };

  return (
    <div
      className="flex flex-col gap-6 mt-4 mb-8"
      data-testid="email-templates-page"
    >
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            Email templates
            {mode === "test" && (
              <Badge variant="outline">
                Test mode – emails are logged, not sent
              </Badge>
            )}
            {mode === "live" && <Badge>Live</Badge>}
          </CardTitle>
          <Button
            size="sm"
            onClick={() => setDraft(blank())}
            data-testid="email-template-add"
          >
            <Plus className="size-4" /> Add template
          </Button>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">Order</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Scenario</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead className="w-20">On</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(templates ?? []).map((t) => (
                <TableRow
                  key={t.id}
                  className={t.active ? "" : "opacity-50"}
                  data-testid="email-template-row"
                >
                  <TableCell>{t.sort_order}</TableCell>
                  <TableCell className="font-medium">{t.name}</TableCell>
                  <TableCell>{t.scenario}</TableCell>
                  <TableCell className="max-w-80 truncate" title={t.subject}>
                    {t.subject}
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={t.active}
                      onCheckedChange={(v) => toggle(t, v)}
                      aria-label="On"
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setDraft({ ...t })}
                      aria-label="Edit"
                    >
                      <Pencil className="size-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="text-xs text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1">
            <span>Merge fields you can use in a subject or message:</span>
            {MERGE_FIELDS.map((f) => (
              <span key={f.key} className="whitespace-nowrap">
                <code>{`{{${f.key}}}`}</code> {f.label.toLowerCase()}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sending settings</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field
            label="From name"
            value={s.from_name}
            onChange={(v) => setS({ ...s, from_name: v })}
          />
          <Field
            label="From address"
            value={s.from_email}
            onChange={(v) => setS({ ...s, from_email: v })}
          />
          <Field
            label="Reply domain (replies are logged on the lead)"
            value={s.reply_domain}
            placeholder="e.g. reply.ecomsyndicatehq.com"
            onChange={(v) => setS({ ...s, reply_domain: v })}
          />
          <Field
            label="Booking link {{booking_link}}"
            value={s.booking_link}
            onChange={(v) => setS({ ...s, booking_link: v })}
          />
          <div className="md:col-span-2 flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Every email is sent from the from address, with Reply-To set to
              the rep's own email
              {s.reply_domain
                ? " and to the reply address, so the lead's answer is also added to the lead's notes"
                : ""}
              .
            </p>
            <Button size="sm" onClick={saveSettings}>
              Save settings
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={!!draft}
        onOpenChange={(v) => !v && !busy && setDraft(null)}
      >
        <DialogContent
          className="sm:max-w-2xl max-h-[92vh] overflow-y-auto"
          data-testid="email-template-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? "Edit template" : "New template"}
            </DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_6rem] gap-3">
                <Field
                  label="Name"
                  value={draft.name}
                  onChange={(v) => setDraft({ ...draft, name: v })}
                />
                <div className="flex flex-col gap-1.5">
                  <Label>Scenario</Label>
                  <Select
                    value={draft.scenario}
                    onValueChange={(v) => setDraft({ ...draft, scenario: v })}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[...new Set([...EMAIL_SCENARIOS, draft.scenario])].map(
                        (x) => (
                          <SelectItem key={x} value={x}>
                            {x}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <Field
                  label="Order"
                  value={String(draft.sort_order)}
                  onChange={(v) =>
                    setDraft({
                      ...draft,
                      sort_order: Number(v.replace(/\D/g, "")) || 0,
                    })
                  }
                />
              </div>
              <Field
                label="Subject"
                value={draft.subject}
                onChange={(v) => setDraft({ ...draft, subject: v })}
              />
              <div className="flex flex-col gap-1.5">
                <Label>Message</Label>
                <Textarea
                  rows={14}
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={draft.active}
                  onCheckedChange={(v) => setDraft({ ...draft, active: v })}
                />
                On (reps can pick it)
              </label>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDraft(null)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              onClick={save}
              disabled={busy}
              data-testid="email-template-save"
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const Field = ({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) => (
  <div className="flex flex-col gap-1.5">
    <Label>{label}</Label>
    <Input
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
);

EmailTemplatesPage.path = "/email-templates";
