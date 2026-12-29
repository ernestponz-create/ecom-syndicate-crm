import { useState } from "react";
import {
  useGetIdentity,
  InfiniteListBase,
  RecordRepresentation,
  ShowBase,
  useShowContext,
  useTranslate,
} from "ra-core";
import type { ShowBaseProps } from "ra-core";
import { useIsMobile } from "@/hooks/use-mobile";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Pencil } from "lucide-react";
import { Link } from "react-router";

import MobileHeader from "../layout/MobileHeader";
import { MobileContent } from "../layout/MobileContent";
import { NoteCreate, NotesIterator, NotesIteratorMobile } from "../notes";
import { NoteCreateSheet } from "../notes/NoteCreateSheet";
import { TagsListEdit } from "./TagsListEdit";
import { ContactEditSheet } from "./ContactEditSheet";
import { ContactStatusSelector } from "./ContactInputs";
import { ContactAssigneeSelector } from "./ContactAssigneeSelector";
import { ContactPersonalInfo } from "./ContactPersonalInfo";
import { ContactBackgroundInfo } from "./ContactBackgroundInfo";
import { ContactTasksList } from "./ContactTasksList";
import type { Contact } from "../types";
import { Avatar } from "./Avatar";
import { StatusBadge } from "../misc/StatusBadge";
import { ContactAside } from "./ContactAside";
import { ContactCalendlyBooking } from "./ContactCalendlyBooking";
import { MobileBackButton } from "../misc/MobileBackButton";
import { ContactCallPanel } from "../leadFixes/ContactCallPanel";
import { ContactCallTimeline } from "../leadFixes/ContactCallTimeline";
import { ContractPanel } from "../contracts/ContractPanel";
import { InvoicePanel } from "../invoices/InvoicePanel";
import { ContactEmailPanel } from "../emails/ContactEmailPanel";
import { ContactCallHistoryPanel } from "../callHistory/ContactCallHistoryPanel";
import { CallHistoryTab } from "../callReports/CallHistoryTab";
import { useCallReports } from "../callReports/useCallReports";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const ContactShow = (props: ShowBaseProps = {}) => {
  const isMobile = useIsMobile();

  return (
    <ShowBase
      queryOptions={{
        onError: isMobile
          ? () => {
              {
                /** Disable error notification as the content handles offline */
              }
            }
          : undefined,
      }}
      {...props}
    >
      {isMobile ? <ContactShowContentMobile /> : <ContactShowContent />}
    </ShowBase>
  );
};

const ContactShowContentMobile = () => {
  const translate = useTranslate();
  const { defaultTitle, record, isPending } = useShowContext<Contact>();
  const { identity } = useGetIdentity();
  const isAdmin = !!identity?.administrator;
  const [noteCreateOpen, setNoteCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const { showAdmin: callHistory } = useCallReports();
  if (isPending || !record) return null;

  const taskCount = record.nb_tasks ?? 0;

  return (
    <>
      {/* We need to repeat the note creation sheet here to support the note 
      create button that is rendered when there are no notes. */}
      <NoteCreateSheet
        open={noteCreateOpen}
        onOpenChange={setNoteCreateOpen}
        contact_id={record.id}
      />
      <ContactEditSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        contactId={record.id}
      />
      <MobileHeader>
        <MobileBackButton />
        <div className="flex flex-1 min-w-0">
          <Link to="/contacts" className="flex-1 min-w-0">
            <h1 className="truncate text-xl font-semibold">{defaultTitle}</h1>
          </Link>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="rounded-full"
          aria-label={translate("ra.action.edit")}
          onClick={() => setEditOpen(true)}
        >
          <Pencil className="size-5" />
        </Button>
      </MobileHeader>
      <MobileContent>
        <div className="mb-6">
          <div className="flex items-center mb-4">
            <Avatar />
            <div className="mx-3 flex-1">
              <h2 className="text-2xl font-semibold tracking-tight">
                <RecordRepresentation />
              </h2>
              <StatusBadge status={record.status} className="mt-1" />
              {record.title ? (
                <div className="text-sm text-muted-foreground">
                  {record.title}
                </div>
              ) : null}
            </div>
          </div>
          <ContactCallPanel />
          <div className="mt-3">
            <ContactCallTimeline />
          </div>
          <div className="mt-3">
            <ContactEmailPanel />
          </div>
          <div className="mt-3">
            <ContractPanel />
          </div>
          <div className="mt-3">
            <InvoicePanel />
          </div>
          {isAdmin && (
            <div className="mt-3">
              <h3 className="mb-2 text-sm font-semibold">
                {tx("Call history")}
              </h3>
              <ContactCallHistoryPanel />
            </div>
          )}
        </div>

        <Tabs defaultValue="notes" className="w-full">
          <TabsList
            className={`grid w-full ${callHistory ? "grid-cols-4" : "grid-cols-3"} h-10`}
          >
            <TabsTrigger value="notes">
              {translate("resources.notes.name", { smart_count: 2 })}
            </TabsTrigger>
            <TabsTrigger value="tasks">
              {translate("crm.common.task_count", {
                smart_count: taskCount ?? 0,
              })}
            </TabsTrigger>
            <TabsTrigger value="details">
              {translate("crm.common.details")}
            </TabsTrigger>
            {callHistory && (
              <TabsTrigger value="calls">{tx("Calls")}</TabsTrigger>
            )}
          </TabsList>

          {callHistory && (
            <TabsContent value="calls" className="mt-2">
              <CallHistoryTab contactId={Number(record.id)} />
            </TabsContent>
          )}

          <TabsContent value="notes" className="mt-2">
            <InfiniteListBase
              resource="contact_notes"
              filter={{ contact_id: record.id }}
              sort={{ field: "date", order: "DESC" }}
              perPage={25}
              disableSyncWithLocation
              storeKey={false}
              empty={
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <p className="text-muted-foreground mb-4">
                    {translate("resources.notes.empty")}
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => setNoteCreateOpen(true)}
                  >
                    {translate("resources.notes.action.add")}
                  </Button>
                </div>
              }
              loading={false}
              error={false}
              queryOptions={{
                onError: () => {
                  /** override to hide notification as error case is handled by NotesIteratorMobile */
                },
              }}
            >
              <NotesIteratorMobile contactId={record.id} showStatus />
            </InfiniteListBase>
          </TabsContent>

          <TabsContent value="tasks" className="mt-4">
            <ContactTasksList />
          </TabsContent>

          <TabsContent value="details" className="mt-4">
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-semibold">{tx("Sales agent")}</h3>
                <Separator />
                <div className="mt-3">
                  <ContactAssigneeSelector />
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold">
                  {translate("resources.notes.fields.status")}
                </h3>
                <Separator />
                <div className="mt-3">
                  <ContactStatusSelector />
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold">
                  {translate(
                    "resources.contacts.field_categories.personal_info",
                  )}
                </h3>
                <Separator />
                <div className="mt-3">
                  <ContactPersonalInfo />
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold">
                  {translate(
                    "resources.contacts.field_categories.background_info",
                  )}
                </h3>
                <Separator />
                <div className="mt-3">
                  <ContactBackgroundInfo />
                </div>
              </div>
              <div>
                <h3 className="text-lg font-semibold">
                  {translate("resources.tags.name", { smart_count: 2 })}
                </h3>
                <Separator />
                <div className="mt-3">
                  <TagsListEdit />
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        <ContactCalendlyBooking />
      </MobileContent>
    </>
  );
};

const ContactShowContent = () => {
  const { record, isPending } = useShowContext<Contact>();
  const { showAdmin: callHistory } = useCallReports();
  if (isPending || !record) return null;

  const notes = (
    <InfiniteListBase
      resource="contact_notes"
      filter={{ contact_id: record.id }}
      sort={{ field: "date", order: "DESC" }}
      perPage={25}
      disableSyncWithLocation
      storeKey={false}
      empty={<NoteCreate reference="contacts" showStatus className="mt-4" />}
    >
      <NotesIterator reference="contacts" showStatus />
    </InfiniteListBase>
  );

  return (
    <div className="mt-2 mb-2 flex gap-6">
      <div className="flex-1 min-w-0">
        <Card className="py-5">
          <CardContent>
            <div className="flex items-center">
              <Avatar width={56} height={56} />
              <div className="ms-4 flex-1">
                <div className="flex flex-wrap items-center gap-3">
                  <h5 className="text-2xl font-semibold tracking-tight">
                    <RecordRepresentation />
                  </h5>
                  <StatusBadge status={record.status} />
                </div>
                {record.title ? (
                  <div className="inline-flex text-sm text-muted-foreground">
                    {record.title}
                  </div>
                ) : null}
              </div>
            </div>
            {callHistory ? (
              <Tabs defaultValue="notes" className="mt-4">
                <TabsList>
                  <TabsTrigger value="notes">{tx("Notes")}</TabsTrigger>
                  <TabsTrigger value="calls" data-testid="call-history-tab">
                    {tx("Call history")}
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="notes">{notes}</TabsContent>
                <TabsContent value="calls">
                  <CallHistoryTab contactId={Number(record.id)} />
                </TabsContent>
              </Tabs>
            ) : (
              notes
            )}
          </CardContent>
        </Card>
        <ContactCalendlyBooking />
      </div>
      <ContactAside />
    </div>
  );
};
