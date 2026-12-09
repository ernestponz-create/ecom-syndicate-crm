// User-journey tags, shown in funnel order. Contacts accumulate one tag
// per step they actually took. Ad source does not belong in tags.

export const JOURNEY_TAG_ORDER = [
  "Arrived on lander",
  "Filled form",
  "Filled quiz",
  "Filled instant form",
  "E-commerce training",
  "Training slot booked",
  "Booked meeting",
  "Meeting completed",
  "Closed won",
  "Canceled",
] as const;

export type JourneyTagName = (typeof JOURNEY_TAG_ORDER)[number];

const ORDER_INDEX = new Map<string, number>(
  JOURNEY_TAG_ORDER.map((name, i) => [name, i]),
);

export function sortJourneyTags<T extends { name: string }>(tags: T[]): T[] {
  return [...tags].sort((a, b) => {
    const ai = ORDER_INDEX.has(a.name)
      ? (ORDER_INDEX.get(a.name) as number)
      : 100;
    const bi = ORDER_INDEX.has(b.name)
      ? (ORDER_INDEX.get(b.name) as number)
      : 100;
    if (ai !== bi) return ai - bi;
    return a.name.localeCompare(b.name);
  });
}

export function journeyTagFromNoteText(text: string): JourneyTagName | null {
  const first = (text || "").trim().split(/\n/)[0].trim();
  const starts = (label: string) =>
    first === label ||
    first.startsWith(label + " ") ||
    first.startsWith(label + ".");
  if (starts("Booked a call or meeting") || starts("Calendly call booked")) {
    return "Booked meeting";
  }
  if (starts("Meeting completed")) return "Meeting completed";
  if (starts("Sale / Closed won")) return "Closed won";
  if (starts("Calendly call CANCELED")) return "Canceled";
  return null;
}
