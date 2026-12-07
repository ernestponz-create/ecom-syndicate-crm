import { describe, expect, it } from "vitest";
import { mergeValues, missingFields, renderMerge } from "./emailMerge.ts";

describe("email merge fields", () => {
  const v = mergeValues(
    { first_name: "Dana", last_name: "-" },
    { first_name: "Carly", last_name: "Goldberg", email: "carly@example.com" },
    "https://calendly.com/x/30min",
    {
      start_time: "2026-12-10T17:00:00Z",
      invitee_timezone: "America/New_York",
      meeting_url: "https://zoom.us/j/1",
    },
  );
  it("fills lead, rep, booking and meeting fields", () => {
    expect(
      renderMerge(
        "Hi {{first_name}}, {{ rep_name }} ({{rep_email}}) {{booking_link}}",
        v,
      ),
    ).toBe(
      "Hi Dana, Carly Goldberg (carly@example.com) https://calendly.com/x/30min",
    );
    expect(v.full_name).toBe("Dana");
    expect(renderMerge("{{meeting_time}}", v)).toContain("December 10");
    expect(renderMerge("{{meeting_time}}", v)).toContain("12:00");
  });
  it("leaves unknown fields and reports missing ones", () => {
    expect(renderMerge("{{nope}}", v)).toBe("{{nope}}");
    const noMeeting = mergeValues({ first_name: "" }, {}, "");
    expect(noMeeting.first_name).toBe("there");
    expect(
      missingFields(
        "{{meeting_time}} {{booking_link}} {{nope}}",
        noMeeting,
      ).sort(),
    ).toEqual(["booking_link", "meeting_time", "nope"]);
  });
});
