import { genericMemo, useFieldValue } from "ra-core";
import type { AnchorHTMLAttributes, MouseEvent } from "react";

import { cn } from "@/lib/utils";
import { formatPhoneToE164 } from "./formatPhoneToE164";
import { requestCall } from "../leadFixes/callGuardStore";

import { tx } from "@/components/atomic-crm/i18n/tx";

/** Lead the number belongs to. When set, a click goes through the calling-hours check
 * and the required call result (leadFixes/CallGuardHost). */
export type PhoneLinkContact = {
  id: string | number;
  first_name?: string | null;
  last_name?: string | null;
  phone_invalid?: boolean | null;
  phone_invalid_reason?: string | null;
};

type PhoneLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  className?: string;
  empty?: string;
  defaultValue?: string | null;
  source?: string;

  record?: Record<string, any>;
  /** Use this when the number is not on a record field. */
  number?: string | null;
  contact?: PhoneLinkContact | null;
};

const PhoneLinkImpl = (inProps: PhoneLinkProps) => {
  const {
    className,
    defaultValue,
    source = "number",
    record,
    number,
    empty,
    contact,
    ...rest
  } = inProps;

  const fieldValue = useFieldValue({
    defaultValue,
    source,
    record,
  });
  const rawValue = number !== undefined ? number : fieldValue;
  const raw = rawValue == null ? "" : String(rawValue);
  const formatted = formatPhoneToE164(raw);

  if (!raw.trim()) {
    return empty ? <span className={className}>{empty}</span> : null;
  }

  if (!formatted) {
    return <span className={className}>{raw}</span>;
  }

  const invalid = !!contact?.phone_invalid;
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    if (!contact) return;
    e.preventDefault();
    requestCall({
      contactId: contact.id,
      contactName:
        [
          contact.first_name,
          contact.last_name && contact.last_name !== "-"
            ? contact.last_name
            : "",
        ]
          .filter(Boolean)
          .join(" ")
          .trim() || "this lead",
      number: raw,
      href: formatted.href,
      e164: formatted.e164,
      phoneInvalid: invalid,
      phoneInvalidReason: contact.phone_invalid_reason,
    });
  };

  return (
    <a
      className={cn(
        "underline hover:no-underline",
        invalid && "line-through text-muted-foreground",
        className,
      )}
      href={formatted.href}
      title={
        invalid
          ? tx("Flagged invalid: %{0}", {
              "0": contact?.phone_invalid_reason ?? "",
            })
          : formatted.e164
      }
      onClick={onClick}
      data-testid="phone-link"
      data-invalid={invalid ? "true" : undefined}
      {...rest}
    >
      {raw}
    </a>
  );
};
PhoneLinkImpl.displayName = "PhoneLinkImpl";

/**
 * Displays a phone number as a clickable tel: link in E.164 form.
 * Click events do not bubble, so it is safe to use inside a list row.
 */
export const PhoneLink = genericMemo(PhoneLinkImpl);
