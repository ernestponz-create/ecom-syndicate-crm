// Loader for the dashboard "Calls due" card, shared with the "Leads by temperature" Warm split so both use the
// same leads, calls, booked and outcome data. Same reads as the Next touch card, but includes unassigned leads
// (admin breakdown shows them). Reps load only their own leads.

import { getSupabaseClient } from "../providers/supabase/supabase";
import { getPrimaryPhoneNumber } from "../misc/formatPhoneToE164";
import type { TimelineCall } from "./callTimeline";
import { BOOKED_TAG_NAMES } from "./bookedLead";
import type { DueLead, DueOutcome } from "./dueCalls";

export type DueCallsLoaded = {
  leads: DueLead[];
  calls: [string, TimelineCall[]][];
  booked: string[];
  outcomes: [string, DueOutcome[]][];
  repNames: Record<string, string>;
};

/** Loads the Calls due data (exported so the "Leads by temperature" Warm split uses the same data). */
export const loadDueCalls = async (
  admin: boolean,
  me: number | string,
): Promise<DueCallsLoaded> => {
  const sb = getSupabaseClient();
  let cq = sb
    .from("contacts_app")
    .select(
      "id, first_name, last_name, status, sales_id, lead_source, submitted_at, first_seen, phone_jsonb, phone_invalid, tags",
    )
    .limit(5000);
  if (!admin) cq = cq.eq("sales_id", me);
  const { data: rows, error } = await cq;
  if (error) throw error;
  const leads: DueLead[] = (rows ?? []).map((r: any) => ({
    ...r,
    phone: getPrimaryPhoneNumber(r.phone_jsonb),
  }));
  const ids = leads.map((l) => l.id);

  const calls = new Map<string, TimelineCall[]>();
  const booked = new Set<string>();
  const outcomes = new Map<string, DueOutcome[]>();
  if (ids.length) {
    const { data: cr, error: e1 } = await sb
      .from("call_results")
      .select("id, contact_id, result, called_at")
      .in("contact_id", ids)
      .order("called_at", { ascending: true })
      .limit(20000);
    if (e1) throw e1;
    for (const c of cr ?? []) {
      const k = String(c.contact_id);
      if (!calls.has(k)) calls.set(k, []);
      calls.get(k)!.push({ id: c.id, result: c.result, called_at: c.called_at });
    }
    const { data: mt, error: e2 } = await sb
      .from("meetings")
      .select("contact_id, status")
      .in("contact_id", ids);
    if (e2) throw e2;
    for (const m of mt ?? [])
      if (m.status !== "canceled" && m.status !== "rescheduled")
        booked.add(String(m.contact_id));
    // All outcomes: booked check, "Not interested" and scheduled "Call back" times.
    const { data: bo, error: e3 } = await sb
      .from("call_outcomes")
      .select("contact_id, outcome, callback_at, created_at")
      .in("contact_id", ids)
      .order("created_at", { ascending: true })
      .limit(20000);
    if (e3) throw e3;
    for (const o of bo ?? []) {
      const k = String(o.contact_id);
      if (o.outcome === "booked") booked.add(k);
      if (!outcomes.has(k)) outcomes.set(k, []);
      outcomes.get(k)!.push({
        outcome: o.outcome,
        callback_at: o.callback_at,
        created_at: o.created_at,
      });
    }
  }
  const { data: bookedTags } = await sb
    .from("tags")
    .select("id, name")
    .in("name", BOOKED_TAG_NAMES);
  const bookedTagIds = new Set(
    (bookedTags ?? []).map((t: { id: number | string }) => String(t.id)),
  );
  for (const l of leads)
    if ((l.tags ?? []).some((t) => bookedTagIds.has(String(t))))
      booked.add(String(l.id));

  const repNames: Record<string, string> = {};
  const { data: sales } = await sb.from("sales").select("id, first_name, last_name");
  for (const s of sales ?? [])
    repNames[String(s.id)] = [s.first_name, s.last_name]
      .filter((x) => x && x !== "-")
      .join(" ");

  return { leads, calls: [...calls.entries()], booked: [...booked],
    outcomes: [...outcomes.entries()],
    repNames,
  };
};

