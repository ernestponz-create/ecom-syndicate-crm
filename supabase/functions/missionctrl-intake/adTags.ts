/** Persona / Stage ad tags accepted onto a MissionCtrl contact. */
export const AD_TAGS = new Set([
  "existing_plateau_red_number",
  "existing_break_even_roas",
  "existing_owner_bottleneck_clarity",
  "existing_all_kpi",
]);

/** Keep allowlisted tags. Callers should already trim values. */
export function acceptedAdTags(values: unknown[]): string[] {
  return [
    ...new Set(
      values.filter(
        (value): value is string =>
          typeof value === "string" && AD_TAGS.has(value),
      ),
    ),
  ];
}
