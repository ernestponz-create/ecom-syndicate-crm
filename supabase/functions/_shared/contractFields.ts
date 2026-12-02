// Pure helpers for the "Send contract" feature: map a CRM lead to a DocuSeal submission.
// No network, no Deno APIs, so they can be unit-tested with `deno test`.
//
// The DocuSeal template must have exactly two parties (roles) named PROVIDER_ROLE and CLIENT_ROLE and
// text/signature/date fields with the names below (DocuSeal matches `values` by field name, case-insensitive;
// an unknown name is silently ignored, so a typo means an empty field, not an error).

export const PROVIDER_ROLE = "Provider";
export const CLIENT_ROLE = "Client";

// Fields owned by the Provider party (Gavriel). Prefilled and read-only for the lead: the terms cannot be edited.
export const PROVIDER_FIELDS = {
  plan: "Plan",
  fee: "Fee",
  term: "Term",
  effectiveDate: "Effective Date",
  paymentOption: "Payment Option",
  providerName: "Provider Name",
  // also on the template, signed in DocuSeal: "Provider Signature", "Provider Date"
} as const;

/** Exact values the DocuSeal select field accepts. Anything else is rejected. */
export const PAYMENT_OPTIONS = ["Option A", "Option B"] as const;
export type PaymentOption = (typeof PAYMENT_OPTIONS)[number];
export const isPaymentOption = (v: unknown): v is PaymentOption =>
  PAYMENT_OPTIONS.includes(v as PaymentOption);

// Fields owned by the Client party (the lead). Prefilled; the lead can correct them, except the email.
export const CLIENT_FIELDS = {
  name: "Client Name",
  email: "Client Email",
  phone: "Client Phone",
  company: "Company",
  address: "Client Address",
  // also on the template, filled by the lead: "Client Signature", "Client Date"
} as const;

export type ContractSettings = {
  enabled: boolean;
  docuseal_base_url: string;
  template_id: number | null;
  provider_name: string;
  provider_email: string;
  signing_order: "provider_first" | "lead_first";
  plan_name: string;
  fee_text: string;
  term_text: string;
  expire_days: number;
};

export type LeadContact = {
  id: number;
  first_name?: string | null;
  last_name?: string | null;
  email_jsonb?: { email?: string | null }[] | null;
  phone_jsonb?: { number?: string | null }[] | null;
  phone_invalid?: boolean | null;
};

export type LeadCompany = {
  name?: string | null;
  address?: string | null;
  city?: string | null;
  state_abbr?: string | null;
  zipcode?: string | null;
  country?: string | null;
} | null;

const EMAIL_RE = /^[^@\s;,<>]+@[^@\s;,<>]+\.[A-Za-z]{2,}$/;

export const leadName = (c: LeadContact) =>
  [c.first_name, c.last_name && c.last_name !== "-" ? c.last_name : ""]
    .map((s) => (s ?? "").trim())
    .filter(Boolean)
    .join(" ");

export const leadEmail = (c: LeadContact): string | null => {
  for (const e of c.email_jsonb ?? []) {
    const v = (e?.email ?? "").trim();
    if (EMAIL_RE.test(v)) return v.toLowerCase();
  }
  return null;
};

export const leadPhone = (c: LeadContact): string => {
  if (c.phone_invalid) return "";
  return (
    (c.phone_jsonb ?? []).find((p) => (p?.number ?? "").trim())?.number ?? ""
  ).trim();
};

export const companyAddress = (co: LeadCompany): string => {
  if (!co) return "";
  const cityLine = [
    co.city,
    [co.state_abbr, co.zipcode].filter(Boolean).join(" "),
  ]
    .filter((s) => s && String(s).trim())
    .join(", ");
  return [co.address, cityLine, co.country]
    .map((s) => (s ?? "").toString().trim())
    .filter(Boolean)
    .join(", ");
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Today's date as YYYY-MM-DD in America/New_York (the date input's value). */
export const todayYmd = (now = new Date(), tz = "America/New_York") =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);

/**
 * Turn a YYYY-MM-DD calendar date into "December 2, 2026".
 * Uses the calendar components, not UTC midnight, so the day cannot shift in ET.
 * Returns null if the string is not a real date.
 */
export const formatEffectiveDate = (ymd: string): string | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd ?? "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  )
    return null;
  return `${MONTHS[month - 1]} ${day}, ${year}`;
};

/** @deprecated prefer formatEffectiveDate(todayYmd(now)) so the written date is the picked calendar day. */
export const effectiveDateText = (now = new Date(), tz = "America/New_York") =>
  formatEffectiveDate(todayYmd(now, tz)) ?? "";

/** Body for POST {base}/api/submissions (DocuSeal 3.4.x, free edition). */
export const buildSubmissionBody = (
  s: ContractSettings,
  c: LeadContact,
  co: LeadCompany,
  opts: {
    contractId: number;
    now?: Date;
    paymentOption: PaymentOption;
    /** YYYY-MM-DD, required. Written on the contract as "December 2, 2026". */
    effectiveDate: string;
  },
) => {
  const email = leadEmail(c);
  if (!email) throw new Error("lead has no usable email");
  if (!s.template_id) throw new Error("no template id configured");
  if (!isPaymentOption(opts.paymentOption))
    throw new Error("payment option must be Option A or Option B");
  const effective = formatEffectiveDate(opts.effectiveDate);
  if (!effective) throw new Error("effective date is required");
  const name = leadName(c) || email;
  const first = (c.first_name ?? "").trim() || name;
  const now = opts.now ?? new Date();
  const expireAt = new Date(
    now.getTime() + s.expire_days * 86400_000,
  ).toISOString();

  const provider = {
    role: PROVIDER_ROLE,
    name: s.provider_name,
    email: s.provider_email,
    order: s.signing_order === "provider_first" ? 0 : 1,
    external_id: `crm-contract-${opts.contractId}-provider`,
    metadata: { crm_contract_id: opts.contractId, crm_contact_id: c.id },
    values: {
      [PROVIDER_FIELDS.plan]: s.plan_name,
      [PROVIDER_FIELDS.fee]: s.fee_text,
      [PROVIDER_FIELDS.term]: s.term_text,
      [PROVIDER_FIELDS.effectiveDate]: effective,
      [PROVIDER_FIELDS.paymentOption]: opts.paymentOption,
      [PROVIDER_FIELDS.providerName]: s.provider_name,
    } as Record<string, string>,
    readonly_fields: Object.values(PROVIDER_FIELDS),
    message: {
      subject: `Please sign first: contract for ${name}`,
      body:
        `Hi {{submitter.first_name}},\n\nThe contract for ${name} is ready. ` +
        `Please review and sign it first; ${first} gets it right after you.\n\n{{submitter.link}}\n\nThe Ecom Syndicate`,
    },
  };
  const client = {
    role: CLIENT_ROLE,
    name,
    email,
    order: s.signing_order === "provider_first" ? 1 : 0,
    external_id: `crm-contract-${opts.contractId}-client`,
    metadata: { crm_contract_id: opts.contractId, crm_contact_id: c.id },
    values: {
      [CLIENT_FIELDS.name]: name,
      [CLIENT_FIELDS.email]: email,
      [CLIENT_FIELDS.phone]: leadPhone(c),
      [CLIENT_FIELDS.company]: co?.name ?? "",
      [CLIENT_FIELDS.address]: companyAddress(co),
    } as Record<string, string>,
    readonly_fields: [CLIENT_FIELDS.email],
    message: {
      subject: `Your agreement with The Ecom Syndicate is ready to sign`,
      body:
        `Hi {{submitter.first_name}},\n\nHere is your agreement with The Ecom Syndicate. ` +
        `Please check your details, then sign:\n\n{{submitter.link}}\n\nThank you,\n{{account.name}}`,
    },
  };

  return {
    template_id: s.template_id,
    name: `Retainer agreement: ${name}`,
    send_email: true,
    order: "preserved",
    reply_to: s.provider_email,
    expire_at: expireAt,
    submitters:
      s.signing_order === "provider_first"
        ? [provider, client]
        : [client, provider],
  };
};

export type ContractStatus =
  | "sending"
  | "sent"
  | "provider_signed"
  | "lead_signed"
  | "completed"
  | "declined"
  | "expired"
  | "failed";

export const ACTIVE_STATUSES: ContractStatus[] = [
  "sending",
  "sent",
  "provider_signed",
  "lead_signed",
];

/** Status after a party finished signing. `have` = which parties have signed (including this one). */
export const statusAfterSigned = (
  role: string,
  have: { provider: boolean; lead: boolean },
): ContractStatus => {
  if (have.provider && have.lead) return "completed";
  return role === PROVIDER_ROLE ? "provider_signed" : "lead_signed";
};
