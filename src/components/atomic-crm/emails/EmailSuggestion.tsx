import { useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Contact } from "../types";
import { EmailComposeDialog, firstEmail } from "./EmailComposeDialog";
import { useEmailTemplates } from "./emailData";

/** After a Quick note call result is picked: offer the matching email template, if there is one. */
export const EmailSuggestion = ({
  scenario,
  contact,
}: {
  scenario: string | null;
  contact: Contact;
}) => {
  const { data: templates } = useEmailTemplates();
  const [open, setOpen] = useState(false);
  const t = scenario
    ? templates?.find((x) => x.scenario === scenario)
    : undefined;
  if (!t || !firstEmail(contact)) return null;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-primary"
        onClick={() => setOpen(true)}
        data-testid="email-suggestion"
      >
        <Mail className="size-4" />
        Send "{t.name}" email
      </Button>
      <EmailComposeDialog
        open={open}
        onOpenChange={setOpen}
        contact={contact}
        initialTemplateId={t.id}
      />
    </>
  );
};
