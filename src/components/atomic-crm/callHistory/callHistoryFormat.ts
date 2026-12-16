import { tx, dateLocale } from "@/components/atomic-crm/i18n/tx";
// Plain-words helpers for the lead page "Call history" panel (Dec 7 2026).

export type PbxCallRow = {
  call_uniqueid: string;
  started_at: string;
  direction: "outbound" | "inbound";
  who: string;
  talk_seconds: number;
  result: string;
  can_play: boolean;
};

/** "Dec 7, 9:34 PM" in Israel time. */
export const fmtIsraelTime = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale(), {
    timeZone: "Asia/Jerusalem",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export const directionLabel = (d: string) =>
  d === "inbound" ? tx("They called us") : tx("We called");

/** "25 sec", "1 min 05 sec"; a call nobody picked up has no talk time. */
export const fmtTalk = (seconds: number | null | undefined) => {
  const n = Math.max(0, Math.round(seconds ?? 0));
  if (n === 0) return tx("no talk time");
  if (n < 60) return tx("%{0} sec", { "0": n });
  const m = Math.floor(n / 60);
  const s = n % 60;
  return s
    ? tx("%{0} min %{1} sec", { "0": m, "1": s.toString().padStart(2, "0") })
    : tx("%{0} min", { "0": m });
};

export const resultTone = (r: string) =>
  r === "Talked"
    ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-100"
    : r === "Voicemail"
      ? "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-100"
      : r === "Wrong number"
        ? "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100"
        : "bg-muted text-muted-foreground";

/** Turns a database error into a sentence a rep can read. */
export const callHistoryErrorText = (message: string | undefined) => {
  if (message?.includes("NOT_YOUR_LEAD"))
    return tx(
      "Call history is only shown for your own leads and leads nobody owns yet.",
    );
  if (message?.includes("CRM_CLOSED_FOR_SHABBAT"))
    return tx("The CRM is closed for Shabbat.");
  return tx("Could not load the call history. Please refresh the page.");
};
