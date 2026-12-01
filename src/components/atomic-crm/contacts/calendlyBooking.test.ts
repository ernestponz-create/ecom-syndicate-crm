import { describe, expect, it } from "vitest";
import {
  buildCalendlyEmbedUrl,
  calendlyEventUrlForSalesId,
  contactDisplayName,
  contactIdFromCalendlyTracking,
  DEFAULT_CALENDLY_EVENT_URL,
  encodeCrmContactId,
  primaryContactEmail,
} from "./calendlyBooking";

describe("calendlyBooking", () => {
  it("uses the funnel event link when no per-agent mapping exists", () => {
    expect(calendlyEventUrlForSalesId(7)).toBe(DEFAULT_CALENDLY_EVENT_URL);
    expect(DEFAULT_CALENDLY_EVENT_URL).toBe(
      "https://calendly.com/ernestponz/30min",
    );
  });

  it("builds an embed URL with prefilled name, email, and contact tracking", () => {
    const url = buildCalendlyEmbedUrl({
      contactId: 78,
      name: "Ad Tracking ACL Test",
      firstName: "Ad Tracking ACL",
      lastName: "Test",
      email: "ad-tracking-acl-test@example.invalid",
      salesId: 7,
    });
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      "https://calendly.com/ernestponz/30min",
    );
    expect(parsed.searchParams.get("hide_gdpr_banner")).toBe("1");
    expect(parsed.searchParams.get("name")).toBe("Ad Tracking ACL Test");
    expect(parsed.searchParams.get("first_name")).toBe("Ad Tracking ACL");
    expect(parsed.searchParams.get("last_name")).toBe("Test");
    expect(parsed.searchParams.get("email")).toBe(
      "ad-tracking-acl-test@example.invalid",
    );
    expect(parsed.searchParams.get("salesforce_uuid")).toBe("esy-contact-78");
    expect(parsed.searchParams.get("utm_source")).toBe("crm");
    expect(parsed.searchParams.get("utm_medium")).toBe("lead-page");
    expect(parsed.searchParams.get("utm_content")).toBe("esy-contact-78");
    expect(url).toContain("name=Ad%20Tracking%20ACL%20Test");
    expect(url).not.toContain("Ad+Tracking");
  });

  it("resolves the CRM contact id from tracking without treating ad ids as contacts", () => {
    expect(encodeCrmContactId(78)).toBe("esy-contact-78");
    expect(
      contactIdFromCalendlyTracking({ salesforce_uuid: "esy-contact-78" }),
    ).toBe(78);
    expect(contactIdFromCalendlyTracking({ utm_content: "contact-78" })).toBe(
      78,
    );
    expect(contactIdFromCalendlyTracking({ utm_content: "12345" })).toBeNull();
    expect(
      contactIdFromCalendlyTracking({
        utm_content: "fb_page_post_welcome",
        salesforce_uuid: "",
      }),
    ).toBeNull();
    expect(contactIdFromCalendlyTracking({})).toBeNull();
  });

  it("picks the work email and display name from a contact", () => {
    expect(
      primaryContactEmail([
        { email: "home@example.com", type: "Home" },
        { email: "work@example.com", type: "Work" },
      ]),
    ).toBe("work@example.com");
    expect(
      contactDisplayName({ first_name: "Ad Tracking ACL", last_name: "Test" }),
    ).toBe("Ad Tracking ACL Test");
  });
});
