import { expect, test } from "./fixtures";

test("contact page shows the invoice panel", async ({
  page,
  createSales,
  createContact,
}) => {
  const sales = await createSales({
    first_name: "John",
    last_name: "Doe",
    email: "john.invoice@example.com",
    password: "password",
  });
  const contact = await createContact({
    first_name: "Jane",
    last_name: "Smith",
    sales_id: sales.id,
  });

  await page.goto(`/#/contacts/${contact.id}/show`);
  await expect(page.getByTestId("invoice-panel")).toBeVisible();
  await expect(page.getByTestId("invoice-balance")).toContainText("Paid");
  await expect(page.getByTestId("invoice-balance")).toContainText(
    "Balance owed",
  );
  await expect(page.getByTestId("invoice-balance")).toContainText(
    "Awaiting payment",
  );
  await expect(page.getByTestId("invoice-balance")).toContainText(
    "Left to invoice",
  );
  await expect(page.getByTestId("send-invoice-button")).toBeVisible();
});
