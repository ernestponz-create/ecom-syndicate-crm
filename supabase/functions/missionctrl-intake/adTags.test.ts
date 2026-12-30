import { describe, expect, it } from "vitest";
import { acceptedAdTags } from "./adTags";

describe("acceptedAdTags", () => {
  it("keeps the three persona tags and the Stage 3 existing_all_kpi tag", () => {
    expect(
      acceptedAdTags([
        "existing_plateau_red_number",
        "existing_break_even_roas",
        "existing_owner_bottleneck_clarity",
        "existing_all_kpi",
      ]),
    ).toEqual([
      "existing_plateau_red_number",
      "existing_break_even_roas",
      "existing_owner_bottleneck_clarity",
      "existing_all_kpi",
    ]);
  });

  it("drops unknown tags and utm_content-style values", () => {
    expect(
      acceptedAdTags(["warm_refund_rate", "existing_all_kpi", "hot"]),
    ).toEqual(["existing_all_kpi"]);
  });
});
