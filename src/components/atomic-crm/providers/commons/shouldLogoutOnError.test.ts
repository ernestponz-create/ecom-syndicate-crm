import { describe, expect, it } from "vitest";
import { shouldLogoutOnError } from "./shouldLogoutOnError";

describe("shouldLogoutOnError", () => {
  it("logs the user out on 401 and a missing auth session", () => {
    expect(shouldLogoutOnError({ status: 401 })).toBe(true);
    expect(
      shouldLogoutOnError({ status: 400, name: "AuthSessionMissingError" }),
    ).toBe(true);
    expect(shouldLogoutOnError({ name: "AuthSessionMissingError" })).toBe(true);
  });

  it("does not log the user out on PostgREST privilege 403s", () => {
    expect(
      shouldLogoutOnError({
        status: 403,
        code: "42501",
        message: "permission denied for table contacts",
      }),
    ).toBe(false);
    expect(
      shouldLogoutOnError({
        status: 403,
        body: {
          code: "42501",
          message: "permission denied for table contacts",
        },
      }),
    ).toBe(false);
  });

  it("does not log the user out on a generic 403 or a 400 schema error", () => {
    expect(shouldLogoutOnError({ status: 403, message: "Forbidden" })).toBe(
      false,
    );
    expect(
      shouldLogoutOnError({
        status: 400,
        code: "PGRST204",
        message: "Could not find the 'company_name' column",
      }),
    ).toBe(false);
  });
});
