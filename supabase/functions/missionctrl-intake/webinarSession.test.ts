import { describe, expect, it } from "vitest";
import { parseWebinarSessionId } from "./webinarSession";

describe("parseWebinarSessionId", () => {
  it("accepts a UUID string", () => {
    expect(parseWebinarSessionId("550E8400-E29B-41D4-A716-446655440000")).toBe(
      "550e8400-e29b-41d4-a716-446655440000",
    );
  });

  it("ignores missing, empty, and invalid values", () => {
    expect(parseWebinarSessionId(undefined)).toBeNull();
    expect(parseWebinarSessionId("")).toBeNull();
    expect(parseWebinarSessionId("not-a-session")).toBeNull();
    expect(parseWebinarSessionId(12)).toBeNull();
    expect(parseWebinarSessionId({ id: "x" })).toBeNull();
  });
});
