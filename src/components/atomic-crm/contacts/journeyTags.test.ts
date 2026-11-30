import { describe, expect, it } from "vitest";
import { journeyTagFromNoteText, sortJourneyTags } from "./journeyTags";

describe("journeyTagFromNoteText", () => {
  it("maps quick notes and Calendly texts to journey tags", () => {
    expect(journeyTagFromNoteText("Booked a call or meeting")).toBe(
      "Booked meeting",
    );
    expect(journeyTagFromNoteText("Calendly call booked\n- Event: 30")).toBe(
      "Booked meeting",
    );
    expect(journeyTagFromNoteText("Meeting completed")).toBe(
      "Meeting completed",
    );
    expect(journeyTagFromNoteText("Sale / Closed won")).toBe("Closed won");
    expect(journeyTagFromNoteText("Calendly call CANCELED\n- Was: x")).toBe(
      "Canceled",
    );
  });

  it("does not treat a reschedule as a cancellation", () => {
    expect(
      journeyTagFromNoteText("Calendly call RESCHEDULED - old slot released"),
    ).toBeNull();
  });
});

describe("sortJourneyTags", () => {
  it("orders tags in funnel sequence", () => {
    const names = sortJourneyTags([
      { name: "Canceled" },
      { name: "Arrived on lander" },
      { name: "Booked meeting" },
      { name: "Filled quiz" },
    ]).map((t) => t.name);
    expect(names).toEqual([
      "Arrived on lander",
      "Filled quiz",
      "Booked meeting",
      "Canceled",
    ]);
  });
});
