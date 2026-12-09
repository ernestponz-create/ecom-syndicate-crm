import {
  ResourceContextProvider,
  ShowBase,
  useDataProvider,
  type DataProvider,
} from "ra-core";
import { render } from "vitest-browser-react";
import { buildContact, buildSale, StoryWrapper } from "@/test/StoryWrapper";
import { ContactAside } from "./ContactAside";
import { MobileSuccess } from "./ContactShow.mobile.stories";

const mockIsMobile = vi.hoisted(() => vi.fn(() => true));
vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: mockIsMobile,
}));

describe("ContactShow", () => {
  beforeEach(() => {
    mockIsMobile.mockReturnValue(true);
  });

  it("renders a safe zero-task label before nb_tasks is available", async () => {
    const screen = await render(<MobileSuccess />);

    await expect
      .element(screen.getByRole("tab", { name: "0 tasks" }))
      .toBeVisible();
    await expect
      .poll(
        () => screen.container.textContent?.includes("%{smart_count}") ?? false,
      )
      .toBe(false);
    await expect
      .poll(() => screen.container.textContent?.includes("||||") ?? false)
      .toBe(false);
  });

  it("updates the contact status from the aside", async () => {
    mockIsMobile.mockReturnValue(false);

    let dataProvider: DataProvider | null = null;
    const contact = buildContact({ status: "warm" });

    const DataProviderListener = () => {
      dataProvider = useDataProvider();
      return null;
    };

    const screen = await render(
      <StoryWrapper data={{ contacts: [contact] }}>
        <DataProviderListener />
        <ResourceContextProvider value="contacts">
          <ShowBase id={contact.id}>
            <ContactAside />
          </ShowBase>
        </ResourceContextProvider>
      </StoryWrapper>,
    );

    await expect
      .element(screen.getByRole("combobox", { name: "Sales agent" }))
      .toBeVisible();

    await expect
      .element(screen.getByRole("combobox").nth(1))
      .toHaveTextContent("Warm");

    await screen.getByRole("combobox").nth(1).click();
    await screen.getByRole("option", { name: /hot/i }).click();

    await expect
      .poll(async () => {
        const { data } = await dataProvider!.getOne("contacts", {
          id: contact.id,
        });
        return data.status;
      })
      .toBe("hot");

    await expect
      .element(screen.getByRole("combobox").nth(1))
      .toHaveTextContent("Hot");
  });

  it("offers DNC in the status picker and saves it", async () => {
    mockIsMobile.mockReturnValue(false);

    let dataProvider: DataProvider | null = null;
    const contact = buildContact({ status: "cold" });

    const DataProviderListener = () => {
      dataProvider = useDataProvider();
      return null;
    };

    const screen = await render(
      <StoryWrapper data={{ contacts: [contact] }}>
        <DataProviderListener />
        <ResourceContextProvider value="contacts">
          <ShowBase id={contact.id}>
            <ContactAside />
          </ShowBase>
        </ResourceContextProvider>
      </StoryWrapper>,
    );

    await screen.getByRole("combobox").nth(1).click();
    // Existing statuses are still offered, in the same order, plus DNC.
    await expect
      .poll(async () =>
        (await screen.getByRole("option").all()).map((o) =>
          o.element().textContent?.trim(),
        ),
      )
      .toEqual(["None", "Cold", "Warm", "Hot", "DNC", "In Contract"]);

    await screen.getByRole("option", { name: /dnc/i }).click();

    await expect
      .poll(async () => {
        const { data } = await dataProvider!.getOne("contacts", {
          id: contact.id,
        });
        return data.status;
      })
      .toBe("dnc");

    await expect
      .element(screen.getByRole("combobox").nth(1))
      .toHaveTextContent("DNC");
  });

  it("assigns the contact from the Sales agent dropdown", async () => {
    mockIsMobile.mockReturnValue(false);

    let dataProvider: DataProvider | null = null;
    const jane = buildSale();
    const carly = buildSale({
      id: 7,
      first_name: "Carly",
      last_name: "Goldberg",
      administrator: false,
      email: "carly@example.com",
      user_id: "7",
    });
    const contact = buildContact({ sales_id: jane.id });

    const DataProviderListener = () => {
      dataProvider = useDataProvider();
      return null;
    };

    const screen = await render(
      <StoryWrapper data={{ contacts: [contact], sales: [jane, carly] }}>
        <DataProviderListener />
        <ResourceContextProvider value="contacts">
          <ShowBase id={contact.id}>
            <ContactAside />
          </ShowBase>
        </ResourceContextProvider>
      </StoryWrapper>,
    );

    const assignee = screen.getByRole("combobox", { name: "Sales agent" });
    await expect.element(assignee).toBeVisible();
    await assignee.click();
    await screen.getByRole("option", { name: /Carly Goldberg/ }).click();

    await expect
      .poll(async () => {
        const { data } = await dataProvider!.getOne("contacts", {
          id: contact.id,
        });
        return data.sales_id;
      })
      .toBe(carly.id);

    await expect.element(assignee).toHaveTextContent("Carly Goldberg");
  });
});
