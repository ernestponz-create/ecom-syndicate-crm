import { useCanAccess, useRecordContext } from "ra-core";

import { Badge } from "@/components/ui/badge";
import type { Contact } from "../types";
import { getLeadFieldLabel, leadFieldGroups } from "./leadFields";

import { tx } from "@/components/atomic-crm/i18n/tx";

const fieldGroups = [
  { key: "lead_source" as const, label: tx("Lead source") },
  ...leadFieldGroups,
];

// Ad tracking (UTM) tags saved by lead-intake. Read-only; empty tags are hidden.
const adTrackingFields = [
  { key: "utm_source" as const, label: tx("Source") },
  { key: "utm_medium" as const, label: tx("Medium") },
  { key: "utm_campaign" as const, label: tx("Campaign") },
  { key: "utm_content" as const, label: tx("Ad") },
  { key: "utm_term" as const, label: tx("Keyword") },
];

const touchFields = [
  { key: "channel", label: tx("Channel") },
  { key: "campaign_name", label: tx("Campaign") },
  { key: "adset_name", label: tx("Ad set") },
  { key: "ad_name", label: tx("Ad") },
  { key: "form_name", label: tx("Form") },
  { key: "fbclid", label: "fbclid" },
] as const;

const extraFields = [
  { key: "meta_lead_id" as const, label: tx("Meta lead ID") },
  { key: "fbc" as const, label: "fbc" },
  { key: "fbp" as const, label: "fbp" },
];

const textValue = (value: unknown) => {
  if (typeof value === "string" && value.trim()) return value.trim();
  return "";
};

const TouchRows = ({
  label,
  touch,
}: {
  label: string;
  touch?: Record<string, unknown> | null;
}) => {
  if (!touch) return null;
  const rows = touchFields
    .map((field) => ({ ...field, value: textValue(touch[field.key]) }))
    .filter((row) => row.value);
  if (!rows.length) return null;
  return (
    <div className="flex flex-col gap-1.5 mt-3">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex flex-row items-baseline justify-between gap-2"
        >
          <span className="text-muted-foreground">{tx(row.label)}</span>
          <span className="text-end break-all">{row.value}</span>
        </div>
      ))}
    </div>
  );
};

const AdTracking = ({ record }: { record: Contact }) => {
  const rows = adTrackingFields
    .map((field) => ({
      ...field,
      value: record[field.key]?.trim(),
    }))
    .filter((row) => row.value);
  const extras = extraFields
    .map((field) => ({
      ...field,
      value: textValue(record[field.key]),
    }))
    .filter((row) => row.value);
  const hasTouch =
    (record.first_touch && Object.keys(record.first_touch).length > 0) ||
    (record.last_touch && Object.keys(record.last_touch).length > 0);
  if (!rows.length && !extras.length && !hasTouch) return null;

  return (
    <div className="flex flex-col gap-1.5 mt-4 pt-3 border-t">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {tx("Ad tracking")}
      </span>
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex flex-row items-baseline justify-between gap-2"
        >
          <span className="text-muted-foreground">{tx(row.label)}</span>
          <span className="text-end break-all">{row.value}</span>
        </div>
      ))}
      {extras.map((row) => (
        <div
          key={row.key}
          className="flex flex-row items-baseline justify-between gap-2"
        >
          <span className="text-muted-foreground">{tx(row.label)}</span>
          <span className="text-end break-all">{row.value}</span>
        </div>
      ))}
      <TouchRows label={tx("First touch")} touch={record.first_touch} />
      <TouchRows label={tx("Last touch")} touch={record.last_touch} />
    </div>
  );
};

// Shows the normalized lead fields (source, readiness, situation, timeline) of a contact,
// followed by the ad tracking block when the viewer is an admin and the lead has tags.
export const ContactLeadInfo = () => {
  const record = useRecordContext<Contact>();
  // Role check uses sales.administrator (same path as Settings / Sales), not email or username.
  const { canAccess: canSeeAdTracking } = useCanAccess({
    action: "read",
    resource: "contact_ad_tracking",
  });
  if (!record) return null;

  const isAdmin = canSeeAdTracking === true;

  const rows = fieldGroups
    .map((group) => ({
      key: group.key,
      label: group.label,
      value: getLeadFieldLabel(group.key, record[group.key]),
    }))
    .filter((row) => row.value);

  return (
    <>
      {rows.length ? (
        <div className="flex flex-col gap-1.5">
          {rows.map((row) => (
            <div
              key={row.key}
              className="flex flex-row items-center justify-between gap-2"
            >
              <span className="text-muted-foreground">{tx(row.label)}</span>
              <Badge variant="secondary" className="font-normal">
                {row.value}
              </Badge>
            </div>
          ))}
        </div>
      ) : (
        <span className="text-muted-foreground text-sm">
          {tx("No lead details yet.")}
        </span>
      )}
      {isAdmin ? <AdTracking record={record} /> : null}
    </>
  );
};
