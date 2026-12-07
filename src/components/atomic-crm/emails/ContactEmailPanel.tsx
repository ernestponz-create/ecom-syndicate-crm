import { useState } from "react";
import { useRecordContext } from "ra-core";
import { CornerDownRight, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { Contact } from "../types";
import { EmailComposeDialog, firstEmail } from "./EmailComposeDialog";
import { fmtWhen, useEmailThread, type EmailSent } from "./emailData";

const STATUS: Record<
  EmailSent["status"],
  { label: string; v: "default" | "outline" | "destructive" | "secondary" }
> = {
  sent: { label: "Sent", v: "secondary" },
  test: { label: "Test – not sent", v: "outline" },
  failed: { label: "Failed", v: "destructive" },
  sending: { label: "Sending", v: "outline" },
};

/** Lead page: "Email" button + the emails sent to this lead, each with the lead's replies under it. */
export const ContactEmailPanel = () => {
  const record = useRecordContext<Contact>();
  const [open, setOpen] = useState(false);
  const { data } = useEmailThread(
    record?.id != null ? Number(record.id) : undefined,
  );
  if (!record) return null;
  const email = firstEmail(record);
  const sent = data?.sent ?? [];
  const replies = data?.replies ?? [];
  const loose = replies.filter(
    (r) => !r.email_sent_id || !sent.some((s) => s.id === r.email_sent_id),
  );

  return (
    <div className="flex flex-col gap-2" data-testid="email-panel">
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!email}
          onClick={() => setOpen(true)}
          data-testid="email-button"
        >
          <Mail className="size-4" />
          Email
        </Button>
        {!email && (
          <div className="text-xs text-muted-foreground mt-1">
            Add an email address to this lead first
          </div>
        )}
      </div>

      {(sent.length > 0 || loose.length > 0) && (
        <div className="flex flex-col gap-2" data-testid="email-thread">
          {sent.slice(0, 5).map((s) => (
            <div key={s.id} className="text-xs border rounded-md p-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className="font-medium truncate max-w-56"
                  title={s.subject}
                >
                  {s.subject}
                </span>
                <Badge
                  variant={STATUS[s.status].v}
                  className="text-[10px] px-1.5 py-0"
                >
                  {STATUS[s.status].label}
                </Badge>
              </div>
              <div className="text-muted-foreground">
                {fmtWhen(s.created_at)}
                {s.template_name ? ` · ${s.template_name}` : ""}
              </div>
              {replies
                .filter((r) => r.email_sent_id === s.id)
                .map((r) => (
                  <div
                    key={r.id}
                    className="mt-1.5 pl-2 border-l-2 border-primary/40"
                    data-testid="email-reply"
                  >
                    <div className="flex items-center gap-1 text-muted-foreground">
                      <CornerDownRight className="size-3" />
                      Reply from {r.from_name || r.from_email} ·{" "}
                      {fmtWhen(r.received_at)}
                      {r.is_test ? " · test" : ""}
                    </div>
                    <div className="line-clamp-3 whitespace-pre-line">
                      {r.text_body}
                    </div>
                  </div>
                ))}
            </div>
          ))}
          {loose.map((r) => (
            <div
              key={r.id}
              className="text-xs border rounded-md p-2"
              data-testid="email-reply"
            >
              <div className="text-muted-foreground">
                Email from {r.from_name || r.from_email} ·{" "}
                {fmtWhen(r.received_at)}
              </div>
              <div className="line-clamp-3 whitespace-pre-line">
                {r.text_body}
              </div>
            </div>
          ))}
        </div>
      )}

      <EmailComposeDialog open={open} onOpenChange={setOpen} contact={record} />
    </div>
  );
};
