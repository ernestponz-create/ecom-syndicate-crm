import { useGetIdentity, useRecordContext, useTranslate } from "ra-core";
import { EditButton } from "@/components/admin/edit-button";
import { DeleteButton } from "@/components/admin";
import { ReferenceManyField } from "@/components/admin/reference-many-field";
import { ShowButton } from "@/components/admin/show-button";

import { AddTask } from "../tasks/AddTask";
import { TasksIterator } from "../tasks/TasksIterator";
import { TagsListEdit } from "./TagsListEdit";
import { ContactStatusSelector } from "./ContactInputs";
import { ContactAssigneeSelector } from "./ContactAssigneeSelector";
import { ContactPersonalInfo } from "./ContactPersonalInfo";
import { ContactBackgroundInfo } from "./ContactBackgroundInfo";
import { ContactLeadInfo } from "./ContactLeadInfo";
import { AsideSection } from "../misc/AsideSection";
import type { Contact } from "../types";
import { ContactMergeButton } from "./ContactMergeButton";
import { ExportVCardButton } from "./ExportVCardButton";
import { ContactCallPanel } from "../leadFixes/ContactCallPanel";
import { ContactCallTimeline } from "../leadFixes/ContactCallTimeline";
import { ContractPanel } from "../contracts/ContractPanel";
import { InvoicePanel } from "../invoices/InvoicePanel";
import { ContactEmailPanel } from "../emails/ContactEmailPanel";
import { ContactCallHistoryPanel } from "../callHistory/ContactCallHistoryPanel";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const ContactAside = ({ link = "edit" }: { link?: "edit" | "show" }) => {
  const record = useRecordContext<Contact>();
  const translate = useTranslate();
  const { identity } = useGetIdentity();
  const isAdmin = !!identity?.administrator;

  if (!record) return null;

  return (
    <div className="hidden sm:block w-92 min-w-92 text-sm">
      <div className="mb-4 -ms-1">
        {link === "edit" ? (
          <EditButton label="resources.contacts.action.edit" />
        ) : (
          <ShowButton label="resources.contacts.action.show" />
        )}
      </div>

      <AsideSection title={tx("Calling")}>
        <ContactCallPanel />
        <ContactCallTimeline />
      </AsideSection>

      {isAdmin && (
        <AsideSection title={tx("Call history")}>
          <ContactCallHistoryPanel />
        </AsideSection>
      )}

      <AsideSection title={tx("Email")}>
        <ContactEmailPanel />
      </AsideSection>

      <AsideSection title={tx("Contract")}>
        <ContractPanel />
      </AsideSection>

      <AsideSection title={tx("Invoice")}>
        <InvoicePanel />
      </AsideSection>

      <AsideSection title={tx("Lead details")}>
        <ContactLeadInfo />
      </AsideSection>

      <AsideSection title={tx("Sales agent")}>
        <ContactAssigneeSelector />
      </AsideSection>

      <AsideSection title={tx("Temperature")}>
        <ContactStatusSelector />
      </AsideSection>

      <AsideSection
        title={translate("resources.contacts.field_categories.personal_info")}
      >
        <ContactPersonalInfo />
      </AsideSection>

      <AsideSection
        title={translate("resources.contacts.field_categories.background_info")}
      >
        <ContactBackgroundInfo />
      </AsideSection>

      <AsideSection
        title={translate("resources.tags.name", { smart_count: 2 })}
      >
        <TagsListEdit />
      </AsideSection>

      <AsideSection
        title={translate("resources.tasks.name", { smart_count: 2 })}
      >
        <ReferenceManyField
          target="contact_id"
          reference="tasks"
          sort={{ field: "due_date", order: "ASC" }}
          perPage={1000}
        >
          <TasksIterator />
        </ReferenceManyField>
        <AddTask />
      </AsideSection>

      {link !== "edit" && (
        <>
          <div className="mt-6 pt-6 border-t hidden sm:flex flex-col gap-2 items-start">
            <ExportVCardButton />
            <ContactMergeButton />
          </div>
          <div className="mt-6 pt-6 border-t hidden sm:flex flex-col gap-2 items-start">
            <DeleteButton
              className="h-6 cursor-pointer hover:bg-destructive/10! text-destructive! border-destructive! focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40"
              size="sm"
            />
          </div>
        </>
      )}
    </div>
  );
};
