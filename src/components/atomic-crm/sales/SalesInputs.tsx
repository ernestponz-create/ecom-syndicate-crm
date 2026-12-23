import {
  email,
  required,
  useGetIdentity,
  useRecordContext,
  useTranslate,
} from "ra-core";
import { useFormContext } from "react-hook-form";
import { BooleanInput } from "@/components/admin/boolean-input";
import { TextInput } from "@/components/admin/text-input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

import type { Sale } from "../types";

import { tx } from "@/components/atomic-crm/i18n/tx";

const ROLE_CHOICES = [
  { id: "admin", name: "Admin" },
  { id: "sales", name: "Standard Sales" },
  { id: "assigned_only", name: "Assigned Only" },
] as const;

function roleFromFlags(administrator?: boolean, assignedOnly?: boolean) {
  if (administrator) return "admin";
  if (assignedOnly) return "assigned_only";
  return "sales";
}

/** Maps the role radio to administrator + assigned_only (mutually exclusive). */
function RoleInput({ readOnly }: { readOnly?: boolean }) {
  const translate = useTranslate();
  const { setValue, watch } = useFormContext();
  const administrator = watch("administrator");
  const assignedOnly = watch("assigned_only");
  const value = roleFromFlags(administrator, assignedOnly);

  return (
    <div className="space-y-2">
      <Label className="text-sm font-medium">
        {translate("resources.sales.fields.role", { _: "Role" })}
      </Label>
      <RadioGroup
        value={value}
        disabled={readOnly}
        onValueChange={(next) => {
          setValue("administrator", next === "admin", { shouldDirty: true });
          setValue("assigned_only", next === "assigned_only", {
            shouldDirty: true,
          });
        }}
        className="gap-2"
        aria-label={translate("resources.sales.fields.role", { _: "Role" })}
      >
        {ROLE_CHOICES.map((choice) => (
          <div key={choice.id} className="flex items-center gap-2">
            <RadioGroupItem value={choice.id} id={`sale-role-${choice.id}`} />
            <Label
              htmlFor={`sale-role-${choice.id}`}
              className="font-normal cursor-pointer"
            >
              {tx(choice.name)}
            </Label>
          </div>
        ))}
      </RadioGroup>
      <p className="text-sm text-muted-foreground">
        {tx(
          "Assigned Only users cannot see or claim leads that nobody owns yet.",
        )}
      </p>
    </div>
  );
}

export function SalesInputs() {
  const { identity } = useGetIdentity();
  const record = useRecordContext<Sale>();
  const editingSelf = record?.id === identity?.id;
  return (
    <div className="space-y-4 w-full">
      <TextInput source="first_name" validate={required()} helperText={false} />
      <TextInput source="last_name" validate={required()} helperText={false} />
      <TextInput
        source="email"
        validate={[required(), email()]}
        helperText={false}
      />
      {/* Backing fields the role radio writes; kept so create/update payloads include them. */}
      <div className="hidden" aria-hidden>
        <BooleanInput source="administrator" helperText={false} />
        <BooleanInput source="assigned_only" helperText={false} />
      </div>
      <RoleInput readOnly={editingSelf} />
      <BooleanInput
        source="disabled"
        readOnly={editingSelf}
        helperText={false}
      />
    </div>
  );
}
