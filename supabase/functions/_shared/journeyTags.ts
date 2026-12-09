// User-journey tags. Contacts accumulate one tag per step they actually took.
// Ad source / campaign never belongs in tags (that stays in contact_ad_tracking).
// Meta instant-form leads never visit the lander, so they must not get
// "Arrived on lander". Website funnel leads get "Arrived on lander" plus
// "Filled quiz" or "Filled form". Deals are not part of this.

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

export const JOURNEY_TAG_COLORS: Record<JourneyTagName, string> = {
  "Arrived on lander": "#cfe2f3",
  "Filled form": "#ffe599",
  "Filled quiz": "#b4a7d6",
  "Filled instant form": "#f9cb9c",
  "E-commerce training": "#d9ead3",
  "Training slot booked": "#b6d7a8",
  "Booked meeting": "#a4c2f4",
  "Meeting completed": "#76a5af",
  "Closed won": "#93c47d",
  Canceled: "#e06666",
};

const JOURNEY_SET = new Set<string>(JOURNEY_TAG_ORDER);

export function isJourneyTagName(name: string): name is JourneyTagName {
  return JOURNEY_SET.has(name);
}

/** Form/quiz/instant-form tags applied by lead-intake. Instant forms never include Arrived on lander. */
export function formJourneyTags(opts: {
  isInstantForm: boolean;
  isQuiz: boolean;
}): JourneyTagName[] {
  // Every new lead from the ads lands in E-commerce training (Calendly booking was removed 2026-12-09).
  if (opts.isInstantForm) return ["Filled instant form", "E-commerce training"];
  if (opts.isQuiz)
    return ["Arrived on lander", "Filled quiz", "E-commerce training"];
  return ["Arrived on lander", "Filled form", "E-commerce training"];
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
  // Reschedules are not cancellations.
  if (starts("Calendly call CANCELED")) return "Canceled";
  return null;
}

type Db = {
  from: (table: string) => any;
};

async function idFor(db: Db, name: JourneyTagName): Promise<number> {
  const { data, error } = await db
    .from("tags")
    .select("id")
    .eq("name", name)
    .limit(1);
  if (error) throw error;
  if (data?.[0]?.id) return data[0].id as number;
  const { data: created, error: e2 } = await db
    .from("tags")
    .insert({ name, color: JOURNEY_TAG_COLORS[name] })
    .select("id")
    .single();
  if (e2) throw e2;
  return created.id as number;
}

/** Add journey tag(s) to a contact, drop any non-journey tags, keep order. */
export async function addJourneyTags(
  db: Db,
  contactId: number,
  names: JourneyTagName[],
): Promise<number[]> {
  const unique = Array.from(new Set(names));
  const addIds = await Promise.all(unique.map((n) => idFor(db, n)));
  const { data: allJourney, error: jErr } = await db
    .from("tags")
    .select("id, name")
    .in("name", [...JOURNEY_TAG_ORDER]);
  if (jErr) throw jErr;
  const journeyIds = new Set(
    (allJourney ?? []).map((t: any) => t.id as number),
  );
  const orderById = new Map<number, number>();
  for (const t of allJourney ?? []) {
    const i = JOURNEY_TAG_ORDER.indexOf(t.name as JourneyTagName);
    if (i >= 0) orderById.set(t.id as number, i);
  }
  const { data: contact, error } = await db
    .from("contacts")
    .select("tags")
    .eq("id", contactId)
    .single();
  if (error) throw error;
  const current = ((contact?.tags ?? []) as number[]).filter((id) =>
    journeyIds.has(id),
  );
  const merged = Array.from(new Set([...current, ...addIds])).sort(
    (a, b) => (orderById.get(a) ?? 99) - (orderById.get(b) ?? 99),
  );
  const { error: uErr } = await db
    .from("contacts")
    .update({ tags: merged })
    .eq("id", contactId);
  if (uErr) throw uErr;
  return merged;
}
