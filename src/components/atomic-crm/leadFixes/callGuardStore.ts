/**
 * Click-to-call guard + required call result, shared through window events so any
 * PhoneLink (list row, contact page) can reach the single <CallGuardHost /> in the layout.
 * The pending result is kept in localStorage so it survives reloads until it is logged.
 */
import type { Identifier } from "ra-core";

import { tx } from "@/components/atomic-crm/i18n/tx";

export type CallRequest = {
  contactId: Identifier;
  contactName: string;
  number: string;
  href: string;
  e164: string;
  phoneInvalid?: boolean;
  phoneInvalidReason?: string | null;
};

export type PendingCall = {
  contactId: Identifier;
  contactName: string;
  phone: string;
  /** When the number was clicked (or when a manual log was opened) */
  calledAt: string;
  source: "click" | "manual";
};

export const CALL_REQUEST_EVENT = "crm:call-request";
export const CALL_RESULT_EVENT = "crm:call-result-open";
const PENDING_KEY = "crm.pendingCallResult";

export const requestCall = (req: CallRequest) => {
  window.dispatchEvent(new CustomEvent(CALL_REQUEST_EVENT, { detail: req }));
};

export const loadPendingCall = (): PendingCall | null => {
  try {
    const raw = window.localStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingCall) : null;
  } catch {
    return null;
  }
};

export const savePendingCall = (p: PendingCall) => {
  window.localStorage.setItem(PENDING_KEY, JSON.stringify(p));
  window.dispatchEvent(new CustomEvent(CALL_RESULT_EVENT, { detail: p }));
};

export const clearPendingCall = () => {
  window.localStorage.removeItem(PENDING_KEY);
};

export const CALL_RESULTS = [
  { value: "reached", label: tx("Reached"), hint: tx("Spoke with the lead") },
  {
    value: "voicemail",
    label: tx("Voicemail"),
    hint: tx("Left a message or went to voicemail"),
  },
  {
    value: "no_answer",
    label: tx("No answer"),
    hint: tx("Rang out, busy or hung up"),
  },
  {
    value: "invalid",
    label: tx("Invalid"),
    hint: tx("Wrong or disconnected number"),
  },
  {
    value: "next_steps_confirmed",
    label: tx("Next steps confirmed"),
    hint: tx("The lead agreed on next steps: the lead turns Hot"),
  },
] as const;

export type CallResultValue = (typeof CALL_RESULTS)[number]["value"];

export const callResultLabel = (v?: string | null) =>
  CALL_RESULTS.find((r) => r.value === v)?.label ?? v ?? "";
