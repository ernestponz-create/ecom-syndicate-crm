import { describe, expect, it } from "vitest";
import {
  outboundNoteText,
  replyNoteText,
  stripQuotedReply,
} from "./emailNotes.ts";

describe("email notes", () => {
  it("strips quoted history from a reply", () => {
    const t =
      "Yes, Thursday works.\nThanks!\n\nOn Mon, Dec 7, 2026 at 7:30 PM Carly <c@x.com> wrote:\n> Hi Dana\n> more";
    expect(stripQuotedReply(t)).toBe("Yes, Thursday works.\nThanks!");
  });
  it("labels test sends and threads replies", () => {
    const o = outboundNoteText({
      id: 5,
      status: "test",
      subject: "Hi",
      body: "a\nb",
      to: "x@y.com",
      repName: "Carly G",
    });
    expect(o).toContain("TEST – not sent");
    expect(o).toContain("Ref: E5");
    expect(o).toContain("> a  \n> b  ");
    const r = replyNoteText({
      fromEmail: "x@y.com",
      fromName: "Dana",
      subject: "Re: Hi",
      text: "ok",
      receivedAt: "2026-12-07T17:00:00Z",
      sent: { id: 5, subject: "Hi", created_at: "2026-12-07T16:00:00Z" },
    });
    expect(r).toContain("Email reply from Dana <x@y.com>");
    expect(r).toContain('In reply to: E5 "Hi"');
  });
});
