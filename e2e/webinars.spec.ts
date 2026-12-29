import { expect, test } from "./fixtures";

test.describe("webinar dates", () => {
  test("admin can add a webinar session from the Webinars screen", async ({
    page,
    createSales,
  }) => {
    await createSales({
      first_name: "Ada",
      last_name: "Admin",
      email: "ada.admin@example.com",
      password: "password",
      administrator: true,
    });

    await page.goto("/");
    await page.getByLabel("Email").fill("ada.admin@example.com");
    await page.getByLabel("Password").fill("password");
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.getByRole("link", { name: "Webinars" }).click();
    await expect(page.getByRole("heading", { name: "Webinars" })).toBeVisible();
    await page.getByRole("button", { name: "Add session" }).click();
    await page.getByLabel("Date").fill("2027-06-15");
    await page.getByLabel("Start time").fill("19:00");
    await page.getByLabel("Timezone").selectOption("America/New_York");
    await page.getByLabel("Length (minutes)").fill("60");
    await page.getByRole("button", { name: "Save" }).click();

    await expect(page.getByText("America/New_York")).toBeVisible();
    await expect(page.getByText("60 min")).toBeVisible();
    await expect(page.getByText("Upcoming")).toBeVisible();
  });
});
