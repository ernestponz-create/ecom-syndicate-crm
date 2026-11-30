import { RecordContextProvider } from "ra-core";
import { render } from "vitest-browser-react";
import { buildContact, StoryWrapper } from "@/test/StoryWrapper";
import { ContactLeadInfo } from "./ContactLeadInfo";

const contactWithAds = () =>
  buildContact({
    lead_source: "quiz",
    utm_source: "meta",
    utm_medium: "paid",
    utm_campaign: "Quiz Leads",
    utm_content: "Main team image",
    utm_term: "Broad",
  });

describe("ContactLeadInfo", () => {
  it("shows ad tracking to admins", async () => {
    const contact = contactWithAds();
    const screen = await render(
      <StoryWrapper>
        <RecordContextProvider value={contact}>
          <ContactLeadInfo />
        </RecordContextProvider>
      </StoryWrapper>,
    );

    await expect.element(screen.getByText("Ad tracking")).toBeVisible();
    await expect.element(screen.getByText("Quiz Leads")).toBeVisible();
  });

  it("hides ad tracking from non-admins", async () => {
    const contact = contactWithAds();
    const screen = await render(
      <StoryWrapper
        authProvider={{
          getIdentity: async () => ({
            id: 7,
            fullName: "Carly Goldberg",
            administrator: false,
          }),
          canAccess: async ({ resource }) =>
            resource !== "contact_ad_tracking" &&
            resource !== "contact_attribution" &&
            resource !== "sales" &&
            resource !== "configuration",
        }}
      >
        <RecordContextProvider value={contact}>
          <ContactLeadInfo />
        </RecordContextProvider>
      </StoryWrapper>,
    );

    await expect.element(screen.getByText("Lead source")).toBeVisible();
    await expect
      .poll(
        () => screen.container.textContent?.includes("Ad tracking") ?? false,
      )
      .toBe(false);
    await expect
      .poll(() => screen.container.textContent?.includes("Quiz Leads") ?? false)
      .toBe(false);
  });
});
