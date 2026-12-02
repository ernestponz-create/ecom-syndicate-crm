export type ContractStatus =
  | "sending"
  | "sent"
  | "provider_signed"
  | "lead_signed"
  | "completed"
  | "declined"
  | "expired"
  | "failed";

export type ContractRow = {
  id: number;
  contact_id: number | null;
  lead_name: string | null;
  lead_email: string | null;
  status: ContractStatus;
  signing_order: "provider_first" | "lead_first" | null;
  submission_url: string | null;
  provider_signed_at: string | null;
  lead_signed_at: string | null;
  completed_at: string | null;
  decline_reason: string | null;
  signed_pdf_path: string | null;
  error: string | null;
  created_at: string;
};

export type ContractSettingsRow = {
  id: number;
  enabled: boolean;
  signing_order: "provider_first" | "lead_first";
};

/** A contract in progress blocks sending another one to the same lead. */
export const isActiveContract = (s?: ContractStatus | null) =>
  s === "sending" ||
  s === "sent" ||
  s === "provider_signed" ||
  s === "lead_signed";

/** Plain-words status line for the lead page. */
export const contractStatusText = (
  c: ContractRow,
  leadFirstName: string,
): string => {
  const lead = leadFirstName || "the lead";
  switch (c.status) {
    case "sending":
      return "Sending…";
    case "sent":
      return c.signing_order === "lead_first"
        ? `Sent. Waiting for ${lead} to sign, then Gavriel`
        : `Sent. Waiting for Gavriel to sign, then ${lead}`;
    case "provider_signed":
      return `Gavriel signed. Waiting for ${lead} to sign`;
    case "lead_signed":
      return `${lead} signed. Waiting for Gavriel to sign`;
    case "completed":
      return "Signed by both. Contract complete";
    case "declined":
      return `Declined${c.decline_reason ? `: ${c.decline_reason}` : ""}`;
    case "expired":
      return "Expired before everyone signed";
    case "failed":
      return "Could not be sent";
    default:
      return c.status;
  }
};

export const contractTone = (s: ContractStatus): "ok" | "wait" | "bad" =>
  s === "completed"
    ? "ok"
    : s === "declined" || s === "expired" || s === "failed"
      ? "bad"
      : "wait";
