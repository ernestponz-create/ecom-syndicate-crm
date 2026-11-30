import { useState } from "react";
import { render } from "vitest-browser-react";
import { page } from "vitest/browser";

import { CALL_DISPOSITIONS } from "./quickNotes";
import { QuickNotesDropdown } from "./QuickNotesDropdown";

const Harness = () => {
  const [value, setValue] = useState("");
  return (
    <div>
      <textarea aria-label="Note" value={value} onChange={() => {}} readOnly />
      <QuickNotesDropdown onSelect={setValue} />
      <div data-testid="filled">{value}</div>
    </div>
  );
};

describe("QuickNotesDropdown", () => {
  it("lists every call disposition and fills the note with the chosen text", async () => {
    const screen = await render(<Harness />);

    await screen.getByRole("button", { name: "Quick notes" }).click();

    for (const text of CALL_DISPOSITIONS) {
      await expect
        .element(page.getByRole("menuitem", { name: text }))
        .toBeVisible();
    }

    await page
      .getByRole("menuitem", { name: "Spoke, interested, send info" })
      .click();

    await expect
      .element(screen.getByTestId("filled"))
      .toHaveTextContent("Spoke, interested, send info");
  });
});
