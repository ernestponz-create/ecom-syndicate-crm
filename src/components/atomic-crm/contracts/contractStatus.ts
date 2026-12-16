import { tx } from "@/components/atomic-crm/i18n/tx";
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
      return tx("Sending…");
    case "sent":
      return c.signing_order === "lead_first"
        ? tx("Sent. Waiting for %{0} to sign, then Gavriel", { "0": lead })
        : tx("Sent. Waiting for Gavriel to sign, then %{0}", { "0": lead });
    case "provider_signed":
      return tx("Gavriel signed. Waiting for %{0} to sign", { "0": lead });
    case "lead_signed":
      return tx("%{0} signed. Waiting for Gavriel to sign", { "0": lead });
    case "completed":
      return tx("Signed by both. Contract complete");
    case "declined":
      return tx("Declined%{0}", {
        "0": c.decline_reason ? `: ${c.decline_reason}` : "",
      });
    case "expired":
      return tx("Expired before everyone signed");
    case "failed":
      return tx("Could not be sent");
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
