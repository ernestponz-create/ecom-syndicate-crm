// Note text for emails on a lead's timeline (contact_notes render as Markdown).
// Shared by email-send (outbound) and email-inbound (replies).

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: "Asia/Jerusalem",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

/** Quote a plain-text body so every line break survives Markdown rendering. */
export function quoteBody(text: string): string {
  return (text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => (l.trim() ? "> " + l.replace(/\s+$/, "") + "  " : ">"))
    .join("\n");
}

export const emailRef = (id: number | string) => `E${id}`;

export function outboundNoteText(p: {
  id: number;
  status: "sent" | "test" | "failed";
  subject: string;
  body: string;
  to: string;
  repName: string;
  templateName?: string | null;
}): string {
  const head =
    p.status === "sent"
      ? `**✉️ Email sent:** ${p.subject}`
      : p.status === "test"
        ? `**✉️ Email (TEST – not sent):** ${p.subject}`
        : `**✉️ Email FAILED to send:** ${p.subject}`;
  const meta = [
    `To: ${p.to}`,
    `From: ${p.repName || "CRM"}`,
    p.templateName ? `Template: ${p.templateName}` : null,
    `Ref: ${emailRef(p.id)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return `${head}\n\n${meta}\n\n${quoteBody(p.body)}`;
}

export function replyNoteText(p: {
  fromEmail: string;
  fromName?: string | null;
  subject?: string | null;
  text: string;
  receivedAt: string;
  sent?: { id: number; subject: string; created_at: string } | null;
  isTest?: boolean;
}): string {
  const who = p.fromName ? `${p.fromName} <${p.fromEmail}>` : p.fromEmail;
  const head = `**↩️ Email reply${p.isTest ? " (TEST)" : ""} from ${who}**`;
  const meta = [
    `Received: ${fmtTime(p.receivedAt)}`,
    p.subject ? `Subject: ${p.subject}` : null,
    p.sent
      ? `In reply to: ${emailRef(p.sent.id)} "${p.sent.subject}" sent ${fmtTime(p.sent.created_at)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return `${head}\n\n${meta}\n\n${quoteBody(p.text || "(no text)")}`;
}

/** Drop the quoted history under a reply ("On ... wrote:", "> ..." lines, Outlook headers). */
export function stripQuotedReply(text: string): string {
  const lines = (text ?? "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = lines[i + 1] ?? "";
    if (/^\s*On .+wrote:\s*$/i.test(l)) break;
    if (/^\s*On .+/i.test(l) && /wrote:\s*$/i.test(next)) break;
    if (/^\s*-{2,}\s*Original Message\s*-{2,}/i.test(l)) break;
    if (
      /^\s*From:\s.+/i.test(l) &&
      out.length > 0 &&
      /^\s*$/.test(lines[i - 1] ?? "")
    )
      break;
    if (/^\s*>/.test(l)) continue;
    out.push(l);
  }
  const t = out.join("\n").trim();
  return (t || (text ?? "").trim()).slice(0, 8000);
}
