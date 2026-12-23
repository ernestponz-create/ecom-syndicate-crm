import { difference, union } from "lodash";
import {
  type Identifier,
  RecordContextProvider,
  RecordRepresentation,
  useGetIdentity,
  useListContext,
  useLocaleState,
  useTimeout,
  useTranslate,
} from "ra-core";
import { type MouseEvent, useCallback, useRef } from "react";
import { Link } from "react-router";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { RotateCcw } from "lucide-react";

import { formatRelativeDate } from "../misc/RelativeDate";
import { isAssignedOnlyIdentity } from "../misc/isAssignedOnly";
import type { Contact } from "../types";
import { Avatar } from "./Avatar";
import { TagsList } from "./TagsList";
import { PhoneLink } from "../misc/PhoneLink";
import { getPrimaryPhoneNumber } from "../misc/formatPhoneToE164";
import { useGetSalesName } from "../sales/useGetSalesName";
import { LeadLocalTime } from "../leadFixes/LeadLocalTime";
import { ClaimLeadButton } from "../leadFixes/ClaimLeadButton";
import { CallWithinBadge } from "../leadFixes/CallWithinBadge";
import { useClaimBlocks } from "../leadFixes/useClaimBlocks";
import { StatusBadge } from "../misc/StatusBadge";

import { tx } from "@/components/atomic-crm/i18n/tx";

export const ContactListContent = () => {
  const translate = useTranslate();
  const {
    data: contacts,
    error,
    isPending,
    onToggleItem,
    onSelect,
    selectedIds,
  } = useListContext<Contact>();
  const lastSelected = useRef<Identifier | null>(null);

  // Handle shift+click to select a range of rows
  const handleToggleItem = useCallback(
    (id: Identifier, event: MouseEvent) => {
      if (!contacts) return;

      const ids = contacts.map((contact) => contact.id);
      const lastSelectedIndex = lastSelected.current
        ? ids.indexOf(lastSelected.current)
        : -1;

      if (event.shiftKey && lastSelectedIndex !== -1) {
        const index = ids.indexOf(id);
        const idsBetweenSelections = ids.slice(
          Math.min(lastSelectedIndex, index),
          Math.max(lastSelectedIndex, index) + 1,
        );

        const isClickedItemSelected = selectedIds?.includes(id);
        const newSelectedIds = isClickedItemSelected
          ? difference(selectedIds, idsBetweenSelections)
          : union(selectedIds, idsBetweenSelections);

        onSelect?.(newSelectedIds);
      } else {
        onToggleItem(id);
      }

      lastSelected.current = id;
    },
    [contacts, selectedIds, onSelect, onToggleItem],
  );

  if (isPending) {
    return <Skeleton className="w-full h-9" />;
  }

  if (error) {
    return null;
  }

  return (
    <div className="md:divide-y">
      {contacts.map((contact) => (
        <RecordContextProvider key={contact.id} value={contact}>
          <ContactItemContent
            contact={contact}
            handleToggleItem={handleToggleItem}
          />
        </RecordContextProvider>
      ))}

      {contacts.length === 0 && (
        <div className="p-4">
          <div className="text-muted-foreground">
            {translate("resources.contacts.empty.title", {})}
          </div>
        </div>
      )}
    </div>
  );
};

const ContactItemContent = ({
  contact,
  handleToggleItem,
}: {
  contact: Contact;
  handleToggleItem: (id: Identifier, event: MouseEvent) => void;
}) => {
  const translate = useTranslate();
  const [locale = "en"] = useLocaleState();
  const { selectedIds } = useListContext<Contact>();
  const lastActivity = contact.last_seen
    ? formatRelativeDate(contact.last_seen, locale)
    : null;

  return (
    <div className="flex flex-row items-center ps-3 pe-5 py-3 hover:bg-muted/60 transition-colors first:rounded-t-xl last:rounded-b-xl">
      <div
        className="px-4 py-3 flex items-center cursor-pointer"
        onClick={(e) => handleToggleItem(contact.id, e)}
      >
        <Checkbox
          className="cursor-pointer"
          checked={selectedIds.includes(contact.id)}
        />
      </div>
      <Link
        to={`/contacts/${contact.id}/show`}
        className="flex-1 flex flex-row gap-4 items-center"
      >
        <Avatar />
        <div className="flex-1 min-w-0">
          <div className="font-semibold flex flex-wrap items-center gap-2">
            {`${contact.first_name} ${contact.last_name ?? ""}`}
            {contact.urgent_follow_up && (
              <span
                className="rounded-full border border-red-400 bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800"
                data-testid="urgent-follow-up-label"
              >
                {tx("Urgent follow-up")}
              </span>
            )}
          </div>
          <ContactAssigneeLabel salesId={contact.sales_id} />
          {contact.title ||
          contact.nb_tasks ||
          (contact.tags && contact.tags.length) ? (
            <div className="text-sm text-muted-foreground">
              {contact.title}
              {contact.nb_tasks
                ? `${contact.title ? " - " : ""}${translate(
                    "crm.common.task_count",
                    {
                      smart_count: contact.nb_tasks,
                    },
                  )}`
                : ""}
              {contact.title || contact.nb_tasks ? <>&nbsp;&nbsp;</> : null}
              <TagsList />
            </div>
          ) : null}
        </div>
        <div className="w-28 shrink-0" data-testid="list-status">
          <StatusBadge status={contact.status} />
        </div>
        {contact.last_seen && (
          <div className="text-end ms-4 w-48 shrink-0">
            <div
              className="text-sm text-muted-foreground"
              title={contact.last_seen}
            >
              {translate("crm.common.last_activity_with_date", {
                date: lastActivity,
              })}
            </div>
          </div>
        )}
      </Link>
      <div className="w-44 shrink-0 flex justify-end">
        <ContactListClaim contact={contact} />
      </div>
      <div className="w-36 shrink-0 flex justify-end">
        <ContactListPhone contact={contact} />
      </div>
    </div>
  );
};

export const ContactListContentMobile = () => {
  const translate = useTranslate();
  const {
    data: contacts,
    error,
    isPending,
    refetch,
  } = useListContext<Contact>();
  const oneSecondHasPassed = useTimeout(1000);

  if (isPending) {
    if (!oneSecondHasPassed) {
      return null;
    }
    return (
      <>
        {[...Array(5)].map((_, index) => (
          <div
            key={index}
            className="flex flex-row items-center py-2 hover:bg-muted transition-colors first:rounded-t-xl last:rounded-b-xl"
          >
            <div className="flex flex-row gap-4 items-center me-4">
              <Skeleton className="w-10 h-10 rounded-full" />
            </div>
            <div className="flex-1 min-w-0">
              <Skeleton className="w-32 h-5 mb-2" />
              <Skeleton className="w-48 h-4" />
            </div>
          </div>
        ))}
      </>
    );
  }

  if (error && !contacts) {
    return (
      <div className="p-4">
        <div className="text-center text-muted-foreground mb-4">
          {translate("resources.contacts.list.error_loading")}
        </div>
        <div className="text-center mt-2">
          <Button
            onClick={() => {
              refetch();
            }}
          >
            <RotateCcw />
            {translate("crm.common.retry")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="md:divide-y">
      {contacts.map((contact) => (
        <RecordContextProvider key={contact.id} value={contact}>
          <ContactItemContentMobile contact={contact} />
        </RecordContextProvider>
      ))}
      {contacts.length === 0 && (
        <div className="p-4">
          <div className="text-muted-foreground">
            {translate("resources.contacts.empty.title")}
          </div>
        </div>
      )}
    </div>
  );
};

const ContactItemContentMobile = ({ contact }: { contact: Contact }) => {
  const translate = useTranslate();
  return (
    <div className="flex flex-row gap-4 items-center py-2 hover:bg-muted transition-colors">
      <Link
        to={`/contacts/${contact.id}/show`}
        className="flex flex-row gap-4 items-center flex-1 min-w-0"
      >
        <Avatar />
        <div className="flex flex-col grow justify-between min-w-0">
          <div className="flex-1 min-w-0">
            <div className="flex justify-between">
              <div className="font-medium flex flex-wrap items-center gap-2">
                <RecordRepresentation />
                {contact.urgent_follow_up && (
                  <span
                    className="rounded-full border border-red-400 bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800"
                    data-testid="urgent-follow-up-label"
                  >
                    {tx("Urgent follow-up")}
                  </span>
                )}
              </div>
            </div>
            <ContactAssigneeLabel salesId={contact.sales_id} />
            <div className="text-sm text-muted-foreground">
              <div className="flex flex-col gap-1">
                {contact.title ? <span>{contact.title}</span> : null}
                {contact.nb_tasks ? (
                  <span>
                    {translate("crm.common.task_count", {
                      smart_count: contact.nb_tasks,
                    })}
                  </span>
                ) : null}
                <TagsList />
              </div>
            </div>
          </div>
        </div>
      </Link>
      <ContactListClaim contact={contact} />
      <ContactListPhone contact={contact} />
    </div>
  );
};

const ContactListClaim = ({ contact }: { contact: Contact }) => {
  const { identity } = useGetIdentity();
  const blocked = useClaimBlocks();
  if (contact.sales_id != null) {
    return contact.call_deadline_at && !contact.phone_invalid ? (
      <div className="shrink-0 pe-2">
        <CallWithinBadge
          deadline={contact.call_deadline_at}
          timezone={contact.call_window_tz}
        />
      </div>
    ) : null;
  }
  // Assigned Only users never see unassigned leads (RLS); hide claim UI too.
  if (isAssignedOnlyIdentity(identity)) return null;
  if (blocked.has(Number(contact.id))) {
    return (
      <div
        className="shrink-0 pe-2 text-xs text-muted-foreground max-w-[11rem] text-end"
        data-testid="claim-blocked"
      >
        {tx("You already had this lead and cannot claim it again")}
      </div>
    );
  }
  return (
    <div className="shrink-0 pe-2">
      <ClaimLeadButton
        contactId={contact.id}
        contactName={`${contact.first_name} ${contact.last_name && contact.last_name !== "-" ? contact.last_name : ""}`.trim()}
      />
    </div>
  );
};

const ContactListPhone = ({ contact }: { contact: Contact }) => {
  const number = getPrimaryPhoneNumber(contact.phone_jsonb);
  if (!number) return null;
  return (
    <div className="shrink-0 text-sm pe-2 flex flex-col items-end gap-0.5">
      <PhoneLink number={number} className="text-sm" contact={contact} />
      {contact.phone_invalid ? (
        <span
          className="text-xs font-medium text-red-600"
          data-testid="list-invalid-badge"
        >
          {tx("Invalid number")}
        </span>
      ) : (
        <LeadLocalTime phone={number} compact />
      )}
    </div>
  );
};

const ContactAssigneeLabel = ({
  salesId,
}: {
  salesId?: Contact["sales_id"];
}) => {
  const name = useGetSalesName(salesId ?? undefined, {
    enabled: salesId != null,
  });
  return (
    <div className="text-xs text-muted-foreground">
      {salesId == null ? (
        <span
          className="inline-flex items-center rounded-md bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
          data-testid="unassigned-label"
        >
          Unassigned: first to claim gets it
        </span>
      ) : (
        tx("Assigned to %{0}", { "0": name || "…" })
      )}
    </div>
  );
};
