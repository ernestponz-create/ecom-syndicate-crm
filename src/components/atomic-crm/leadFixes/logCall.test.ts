import { describe, expect, it } from "vitest";
import {
  STEP1_OPTIONS,
  STEP2_OPTIONS,
  defaultNextStepAt,
  nextStepInLeadTime,
  noteWithSkippedOutcome,
  reuseExistingResult,
  step2Plan,
  validateStep2,
} from "./logCall";

describe("Log call options", () => {
  it("step 1 offers exactly the four answers", () => {
    expect(STEP1_OPTIONS.map((o) => o.value)).toEqual([
      "no_answer",
      "voicemail",
      "invalid",
      "reached",
    ]);
  });
  it("step 2 has no Wrong number (it is step 1's invalid)", () => {
    expect(STEP2_OPTIONS.map((o) => o.value)).toEqual([
      "booked",
      "call_back",
      "next_steps",
      "not_interested",
    ]);
  });
});

describe("step2Plan", () => {
  it.each(["booked", "call_back", "not_interested"] as const)(
    "%s saves a reached result plus the outcome",
    (c) => {
      expect(step2Plan(c, true)).toEqual({
        result: "reached",
        outcome: c,
        outcomeSkipped: false,
      });
    },
  );
  it("next steps agreed saves next_steps_confirmed (Hot trigger) and no outcome row", () => {
    expect(step2Plan("next_steps", true)).toEqual({
      result: "next_steps_confirmed",
      outcome: null,
      outcomeSkipped: false,
    });
  });
  it("with call outcomes switched off only the result is saved", () => {
    expect(step2Plan("booked", false)).toEqual({
      result: "reached",
      outcome: null,
      outcomeSkipped: true,
    });
    expect(step2Plan("next_steps", false).result).toBe("next_steps_confirmed");
  });
});

describe("validateStep2", () => {
  it("needs a choice", () => expect(validateStep2(null, "")).toMatch(/Pick/));
  it("booked needs a valid meeting time", () => {
    expect(validateStep2("booked", "")).toMatch(/meeting/);
    expect(validateStep2("booked", "nope")).toMatch(/valid/);
    expect(validateStep2("booked", "2026-12-20T10:00")).toBeNull();
  });
  it("call back and not interested need nothing more", () => {
    expect(validateStep2("call_back", "")).toBeNull();
    expect(validateStep2("not_interested", "")).toBeNull();
  });
  it("next steps agreed needs a valid date and time", () => {
    expect(validateStep2("next_steps", "")).toMatch(/date and time/);
    expect(validateStep2("next_steps", "", "")).toMatch(
      /Next steps agreed needs the next step date and time/,
    );
    expect(validateStep2("next_steps", "", "nope")).toMatch(/valid/);
    expect(validateStep2("next_steps", "", "2026-12-16T10:00")).toBeNull();
  });
  it("the next step time does not affect booked", () => {
    expect(validateStep2("booked", "", "2026-12-16T10:00")).toMatch(/meeting/);
  });
});

describe("next step defaults", () => {
  it("defaults to tomorrow 10:00 local", () => {
    expect(defaultNextStepAt(new Date(2026, 11, 14, 19, 30))).toBe(
      "2026-12-15T10:00",
    );
    expect(defaultNextStepAt(new Date(2026, 11, 31, 8, 0))).toBe(
      "2027-01-01T10:00",
    );
  });
  it("shows the lead's local time when the zone is known", () => {
    expect(nextStepInLeadTime("2026-12-16T10:00", null)).toBeNull();
    expect(nextStepInLeadTime("", "America/Chicago")).toBeNull();
    const t = nextStepInLeadTime("2026-12-16T10:00", "America/Chicago");
    expect(t).toMatch(/Dec 16/);
  });
});

describe("noteWithSkippedOutcome", () => {
  it("keeps what the rep chose", () => {
    expect(
      noteWithSkippedOutcome("booked", "2026-12-20T10:00", "hi"),
    ).toContain("Booked (2026-12-20T10:00)");
    expect(noteWithSkippedOutcome("not_interested", "", "")).toMatch(
      /^\[Outcome: Not interested/,
    );
  });
});

describe("reuseExistingResult", () => {
  it("inserts when nothing exists", () =>
    expect(reuseExistingResult([], "reached")).toEqual({ action: "insert" }));
  it("never adds a second reached attempt for the same call", () => {
    expect(
      reuseExistingResult([{ id: 1, result: "reached" }], "reached"),
    ).toEqual({
      action: "skip",
    });
  });
  it("upgrades an existing reached row to next steps", () => {
    expect(
      reuseExistingResult(
        [{ id: 7, result: "reached" }],
        "next_steps_confirmed",
      ),
    ).toEqual({ action: "update", id: 7 });
  });
  it("keeps an existing next steps row", () => {
    expect(
      reuseExistingResult(
        [{ id: 7, result: "next_steps_confirmed" }],
        "reached",
      ),
    ).toEqual({ action: "skip" });
  });
});
