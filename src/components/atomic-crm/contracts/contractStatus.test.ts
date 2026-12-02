import { describe, expect, it } from "vitest";
import {
  contractStatusText,
  contractTone,
  isActiveContract,
  type ContractRow,
} from "./contractStatus";

const row = (over: Partial<ContractRow>): ContractRow => ({
  id: 1,
  contact_id: 5,
  lead_name: "Jane Doe",
  lead_email: "jane@example.com",
  status: "sent",
  signing_order: "provider_first",
  submission_url: null,
  provider_signed_at: null,
  lead_signed_at: null,
  completed_at: null,
  decline_reason: null,
  signed_pdf_path: null,
  error: null,
  created_at: "2026-12-02T20:00:00Z",
  ...over,
});

describe("contract status", () => {
  it("says who is next", () => {
    expect(contractStatusText(row({}), "Jane")).toBe(
      "Sent. Waiting for Gavriel to sign, then Jane",
    );
    expect(
      contractStatusText(row({ signing_order: "lead_first" }), "Jane"),
    ).toBe("Sent. Waiting for Jane to sign, then Gavriel");
    expect(contractStatusText(row({ status: "provider_signed" }), "Jane")).toBe(
      "Gavriel signed. Waiting for Jane to sign",
    );
    expect(contractStatusText(row({ status: "lead_signed" }), "")).toBe(
      "the lead signed. Waiting for Gavriel to sign",
    );
    expect(
      contractStatusText(
        row({ status: "declined", decline_reason: "too high" }),
        "Jane",
      ),
    ).toBe("Declined: too high");
  });
  it("blocks a second contract only while one is in progress", () => {
    for (const s of [
      "sending",
      "sent",
      "provider_signed",
      "lead_signed",
    ] as const)
      expect(isActiveContract(s)).toBe(true);
    for (const s of ["completed", "declined", "expired", "failed"] as const)
      expect(isActiveContract(s)).toBe(false);
    expect(isActiveContract(undefined)).toBe(false);
  });
  it("tones", () => {
    expect(contractTone("completed")).toBe("ok");
    expect(contractTone("failed")).toBe("bad");
    expect(contractTone("sent")).toBe("wait");
  });
});
