import { describe, expect, it } from "vitest";
import { mergeValues, missingFields, renderMerge } from "./emailMerge.ts";

describe("email merge fields", () => {
  const v = mergeValues(
    { first_name: "Dana", last_name: "-" },
    { first_name: "Carly", last_name: "Goldberg", email: "carly@example.com" },
    {
      start_time: "2026-12-10T17:00:00Z",
      invitee_timezone: "America/New_York",
      meeting_url: "https://zoom.us/j/1",
    },
  );
  it("fills lead, rep and meeting fields", () => {
    expect(
      renderMerge(
        "Hi {{first_name}}, {{ rep_name }} ({{rep_email}})",
        v,
      ),
    ).toBe(
      "Hi Dana, Carly Goldberg (carly@example.com)",
    );
    expect(v.full_name).toBe("Dana");
    expect(renderMerge("{{meeting_time}}", v)).toContain("December 10");
    expect(renderMerge("{{meeting_time}}", v)).toContain("12:00");
  });
  it("leaves unknown fields and reports missing ones", () => {
    expect(renderMerge("{{nope}}", v)).toBe("{{nope}}");
    const noMeeting = mergeValues({ first_name: "" }, {});
    expect(noMeeting.first_name).toBe("there");
    expect(
      missingFields(
        "{{meeting_time}} {{nope}}",
        noMeeting,
      ).sort(),
    ).toEqual(["meeting_time", "nope"]);
  });
});
