import { ResourceContextProvider, ShowBase } from "ra-core";
import { render } from "vitest-browser-react";
import { buildContact, StoryWrapper } from "@/test/StoryWrapper";
import { InvoicePanel } from "./InvoicePanel";

vi.mock("../providers/supabase/supabase", () => ({
  getSupabaseClient: () => ({
    functions: {
      invoke: async () => ({
        data: { ok: true, configured: true, max_total_cents: 1_000_000 },
        error: null,
      }),
    },
  }),
}));

describe("InvoicePanel", () => {
  it("shows paid and remaining, and asks for confirmation before sending", async () => {
    const contact = buildContact({
      id: 1,
      first_name: "Alex",
      last_name: "Rivera",
      email_jsonb: [{ email: "alex.rivera@example.com", type: "Work" }],
    });

    const screen = await render(
      <StoryWrapper
        data={{
          contacts: [contact],
          invoice_settings: [{ id: 1, max_total_cents: 1_000_000 }],
          invoice_contracts: [
            {
              id: 1,
              contact_id: 1,
              locked_total_cents: 1_000_000,
              status: "open",
              started_at: "2026-12-01T00:00:00.000Z",
            },
          ],
          invoices: [
            {
              id: 11,
              contract_id: 1,
              contact_id: 1,
              amount_cents: 400_000,
              currency: "USD",
              status: "paid",
              hosted_url: "https://invoice.example.com/pay/demo",
              invoice_number: "INV-DEMO-1",
              recipient_name: "Alex Rivera",
              recipient_email: "alex.rivera@example.com",
              sent_by_sales_id: 0,
              error: null,
              created_at: "2026-12-01T00:00:00.000Z",
            },
            {
              id: 12,
              contract_id: 1,
              contact_id: 1,
              amount_cents: 250_000,
              currency: "USD",
              status: "sent",
              hosted_url: "https://invoice.example.com/pay/demo-open",
              invoice_number: "INV-DEMO-2",
              recipient_name: "Alex Rivera",
              recipient_email: "alex.rivera@example.com",
              sent_by_sales_id: 0,
              error: null,
              created_at: "2026-12-10T00:00:00.000Z",
            },
          ],
        }}
      >
        <ResourceContextProvider value="contacts">
          <ShowBase id={contact.id}>
            <InvoicePanel />
          </ShowBase>
        </ResourceContextProvider>
      </StoryWrapper>,
    );

    await expect
      .element(screen.getByTestId("invoice-balance"))
      .toHaveTextContent("Paid $4,000.00");
    await expect
      .element(screen.getByTestId("invoice-balance"))
      .toHaveTextContent("Balance owed $6,000.00");
    await expect
      .element(screen.getByTestId("invoice-balance"))
      .toHaveTextContent("Awaiting payment $2,500.00");
    await expect
      .element(screen.getByTestId("invoice-balance"))
      .toHaveTextContent("Left to invoice $3,500.00");
    await expect
      .element(screen.getByTestId("invoice-link-11"))
      .toHaveAttribute("href", "https://invoice.example.com/pay/demo");

    await screen.getByTestId("send-invoice-button").click();
    await expect
      .element(screen.getByTestId("invoice-confirm-recipient"))
      .toHaveTextContent("Alex Rivera");
    await expect
      .element(screen.getByTestId("invoice-confirm-recipient"))
      .toHaveTextContent("alex.rivera@example.com");
    await expect
      .element(screen.getByTestId("invoice-confirm-recipient"))
      .toHaveTextContent("Balance owed: $6,000.00");
    await expect
      .element(screen.getByTestId("invoice-confirm-recipient"))
      .toHaveTextContent("Awaiting payment: $2,500.00");
    await expect
      .element(screen.getByTestId("invoice-confirm-recipient"))
      .toHaveTextContent("Left to invoice: $3,500.00");
  });
});
