import { describe, expect, it } from "vitest";

import { isAssignedOnlyIdentity } from "./isAssignedOnly";

describe("isAssignedOnlyIdentity", () => {
  it("is false for missing identity", () => {
    expect(isAssignedOnlyIdentity(undefined)).toBe(false);
    expect(isAssignedOnlyIdentity(null)).toBe(false);
  });

  it("is false for standard sales and admins", () => {
    expect(isAssignedOnlyIdentity({ administrator: false })).toBe(false);
    expect(
      isAssignedOnlyIdentity({ administrator: false, assigned_only: false }),
    ).toBe(false);
    expect(
      isAssignedOnlyIdentity({ administrator: true, assigned_only: true }),
    ).toBe(false);
  });

  it("is true only for non-admin assigned_only users", () => {
    expect(
      isAssignedOnlyIdentity({ administrator: false, assigned_only: true }),
    ).toBe(true);
  });
});
