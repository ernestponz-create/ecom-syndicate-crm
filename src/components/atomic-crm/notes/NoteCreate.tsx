import {
  CreateBase,
  Form,
  useGetIdentity,
  useListContext,
  useNotify,
  useRecordContext,
  useResourceContext,
  useTranslate,
  useUpdate,
  type Identifier,
  type RaRecord,
} from "ra-core";
import { useFormContext } from "react-hook-form";
import { SaveButton } from "@/components/admin/form";
import { cn } from "@/lib/utils";

import { NoteInputs } from "./NoteInputs";
import { getCurrentDate } from "./utils";
import { foreignKeyMapping } from "./foreignKeyMapping";
import type { Contact } from "../types";
import { QuickNotesDropdown } from "./QuickNotesDropdown";
import { EmailSuggestion } from "../emails/EmailSuggestion";
import { useState } from "react";

export const NoteCreate = ({
  reference,
  showStatus,
  className,
}: {
  reference: "contacts" | "deals";
  showStatus?: boolean;
  className?: string;
}) => {
  const resource = useResourceContext();
  const record = useRecordContext();
  const { identity } = useGetIdentity();
  const [updateContact] = useUpdate();
  const notify = useNotify();

  if (!record || !identity) return null;

  const defaultStatus = reference === "contacts" ? record.status : undefined;

  // Picking DNC in the note's Status dropdown saves the lead as DNC right
  // away (no note needed). Other statuses are still saved with the note.
  const handleStatusPicked =
    reference === "contacts"
      ? (status: string) => {
          if (status !== "dnc" || record.status === "dnc") return;
          updateContact(
            "contacts",
            {
              id: record.id,
              data: { status: "dnc" },
              previousData: record,
            },
            {
              mutationMode: "optimistic",
              onError: (error: any) => {
                notify(
                  typeof error === "string"
                    ? error
                    : error?.message || "ra.notification.http_error",
                  { type: "error" },
                );
              },
            },
          );
        }
      : undefined;

  return (
    <CreateBase resource={resource} redirect={false}>
      <Form>
        <div className={cn("space-y-3", className)}>
          <NoteInputs
            defaultStatus={defaultStatus}
            showStatus={showStatus}
            onStatusPicked={handleStatusPicked}
            showAssignee={reference === "contacts"}
            assigneeRecord={record as Contact}
          />
          <NoteCreateButton
            defaultStatus={defaultStatus}
            record={record}
            reference={reference}
          />
        </div>
      </Form>
    </CreateBase>
  );
};

const NoteCreateButton = ({
  defaultStatus,
  reference,
  record,
}: {
  defaultStatus?: string;
  reference: "contacts" | "deals";
  record: RaRecord<Identifier>;
}) => {
  const [update] = useUpdate();
  const notify = useNotify();
  const translate = useTranslate();
  const { identity } = useGetIdentity();
  const { reset, setValue, setFocus } = useFormContext();
  const { refetch } = useListContext();
  const [picked, setPicked] = useState<string | null>(null);

  if (!record || !identity) return null;

  const resetValues: {
    date: string;
    text: null;
    attachments: null;
    status?: string;
  } = {
    date: getCurrentDate(),
    text: null,
    attachments: null,
  };

  const handleSuccess = (data: any) => {
    if (reference === "contacts") {
      resetValues.status = data.status ?? defaultStatus;
    }

    reset(resetValues, { keepValues: false });
    refetch();
    update(reference, {
      id: (record && record.id) as unknown as Identifier,
      data: {
        last_seen:
          reference === "contacts" ? new Date().toISOString() : undefined,
        status: data.status,
      },
      previousData: record,
    });
    notify("resources.notes.added", {
      messageArgs: {
        _: "Note added",
      },
    });
  };

  const fillQuickNote = (text: string) => {
    setValue("text", text, { shouldDirty: true, shouldValidate: true });
    setPicked(text);
    setTimeout(() => setFocus("text"), 0);
  };

  return (
    <div className="flex justify-end items-center gap-2 flex-wrap">
      {reference === "contacts" ? (
        <EmailSuggestion scenario={picked} contact={record as Contact} />
      ) : null}
      {reference === "contacts" ? (
        <QuickNotesDropdown onSelect={fillQuickNote} />
      ) : null}
      <SaveButton
        type="button"
        label={translate("resources.notes.action.add_this")}
        transform={(data) => ({
          ...data,
          [foreignKeyMapping[reference]]: record.id,
          sales_id: identity.id,
          date: new Date(data.date || getCurrentDate()).toISOString(),
        })}
        mutationOptions={{
          onSuccess: handleSuccess,
        }}
      />
    </div>
  );
};
