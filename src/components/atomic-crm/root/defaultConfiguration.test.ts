import { describe, expect, it } from "vitest";

import { temperatureValues } from "../contacts/leadFields";
import { defaultNoteStatuses } from "./defaultConfiguration";

describe("lead statuses", () => {
  it("adds DNC after Hot and keeps the existing statuses unchanged", () => {
    expect(defaultNoteStatuses).toEqual([
      { value: "cold", label: "Cold", color: "#7dbde8" },
      { value: "warm", label: "Warm", color: "#e8cb7d" },
      { value: "hot", label: "Hot", color: "#e88b7d" },
      { value: "dnc", label: "DNC", color: "#6b7280" },
      { value: "in-contract", label: "In Contract", color: "#a4e87d" },
    ]);
  });

  it("lists DNC in the Temperature filter next to hot, warm and cold", () => {
    expect(temperatureValues).toEqual(["hot", "warm", "cold", "dnc"]);
    const filterValues = defaultNoteStatuses
      .filter((s) => temperatureValues.includes(s.value))
      .map((s) => s.value);
    expect(filterValues).toEqual(["cold", "warm", "hot", "dnc"]);
  });
});
