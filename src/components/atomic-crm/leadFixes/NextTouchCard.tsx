import { useEffect, useState } from "react";
import { useGetIdentity } from "ra-core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ExternalLink, PhoneCall, Smile } from "lucide-react";
import { getSupabaseClient } from "../providers/supabase/supabase";
import { PhoneLink } from "../misc/PhoneLink";
import { getPrimaryPhoneNumber } from "../misc/formatPhoneToE164";
import { LeadLocalTime } from "./LeadLocalTime";
import type { TimelineCall } from "./callTimeline";
import { pickNextTouch, type NextTouchLead } from "./nextTouch";
import { BOOKED_TAG_NAMES } from "./bookedLead";

import { tx } from "@/components/atomic-crm/i18n/tx";

type Loaded = {
  leads: NextTouchLead[];
  calls: [string, TimelineCall[]][];
  booked: string[];
  repNames: Record<string, string>;
};

/** Loads everything the pick needs with RLS-safe reads every signed-in user already has (no call_attempts). */
const loadNextTouch = async (
  admin: boolean,
  me: number | string,
): Promise<Loaded> => {
  const sb = getSupabaseClient();
  let cq = sb
    .from("contacts_app")
    .select(
      "id, first_name, last_name, status, sales_id, lead_source, submitted_at, first_seen, phone_jsonb, phone_invalid, tags",
    )
    .not("sales_id", "is", null)
    .limit(5000);
  if (!admin) cq = cq.eq("sales_id", me);
  const { data: rows, error } = await cq;
  if (error) throw error;
  const leads: NextTouchLead[] = (rows ?? []).map((r: any) => ({
    ...r,
    phone: getPrimaryPhoneNumber(r.phone_jsonb),
  }));
  const ids = leads.map((l) => l.id);

  const calls = new Map<string, TimelineCall[]>();
  const booked = new Set<string>();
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
      calls
        .get(k)!
        .push({ id: c.id, result: c.result, called_at: c.called_at });
    }
    // Booked leads: same signals as the call timeline's shared booked check (leadFixes/bookedLead.ts):
    // a meeting record that is not canceled, the "Booked meeting" / "Meeting completed" tag, or a
    // "Booked" call outcome.
    const { data: mt, error: e2 } = await sb
      .from("meetings")
      .select("contact_id, status")
      .in("contact_id", ids);
    if (e2) throw e2;
    for (const m of mt ?? [])
      if (m.status !== "canceled" && m.status !== "rescheduled")
        booked.add(String(m.contact_id));
    const { data: bo } = await sb
      .from("call_outcomes")
      .select("contact_id")
      .in("contact_id", ids)
      .eq("outcome", "booked");
    for (const o of bo ?? []) booked.add(String(o.contact_id));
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
  if (admin) {
    const { data: sales } = await sb
      .from("sales")
      .select("id, first_name, last_name");
    for (const s of sales ?? [])
      repNames[String(s.id)] = [s.first_name, s.last_name]
        .filter((x) => x && x !== "-")
        .join(" ");
  }

  return {
    leads,
    calls: [...calls.entries()],
    booked: [...booked],
    repNames,
  };
};

const useNow = () => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
};

/** Contacts list: one card under the unassigned banner showing the one lead to call next. */
export const NextTouchCard = () => {
  const { identity } = useGetIdentity();
  const admin = !!identity?.administrator;
  const me = identity?.id;
  const now = useNow();
  const { data, isPending, isError } = useQuery({
    queryKey: ["next_touch", admin ? "team" : String(me)],
    enabled: me != null,
    queryFn: () => loadNextTouch(admin, me as number | string),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });

  if (!identity || isPending || isError || !data) return null;

  const pick = pickNextTouch(
    data.leads,
    new Map(data.calls),
    new Set(data.booked),
    null,
    now,
  );

  if (!pick) {
    return (
      <div
        data-testid="next-touch-card"
        data-state="done"
        className="flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 dark:bg-emerald-950"
      >
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300">
          <Smile className="size-7" />
        </span>
        <div className="flex flex-col gap-0.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            {tx("Next touch")}
          </div>
          <div className="text-base font-semibold text-emerald-900 dark:text-emerald-100">
            {tx("All done with your call cadences!")}
          </div>
        </div>
      </div>
    );
  }

  const l = pick.lead;
  const name = [
    l.first_name,
    l.last_name && l.last_name !== "-" ? l.last_name : "",
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
  const rep = l.sales_id != null ? data.repNames[String(l.sales_id)] : "";

  return (
    <div
      data-testid="next-touch-card"
      data-state="lead"
      data-contact-id={String(l.id)}
      className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-emerald-300 bg-white px-4 py-3 shadow-sm dark:bg-card"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
          <PhoneCall className="size-3.5" />
          {tx("Next touch")}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-lg font-semibold">{name}</span>
          {l.phone && (
            <PhoneLink
              number={l.phone}
              className="text-sm"
              contact={{
                id: l.id,
                first_name: l.first_name,
                last_name: l.last_name,
                phone_invalid: l.phone_invalid,
              }}
            />
          )}
          <LeadLocalTime phone={l.phone} compact />
          {admin && rep && (
            <span className="text-xs text-muted-foreground">
              {tx("Assigned to")} {rep}
            </span>
          )}
        </div>
        <div>
          <span
            data-testid="next-touch-reason"
            className={
              "inline-block rounded-md px-2 py-1 text-[11.5px] font-bold leading-snug text-white " +
              (pick.overdue ? "bg-red-700" : "bg-sky-900")
            }
          >
            {pick.reason}
          </span>
        </div>
      </div>
      <Link
        to={"/contacts/" + l.id + "/show"}
        data-testid="next-touch-open"
        className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90"
      >
        <ExternalLink className="size-4" />
        {tx("Open lead")}
      </Link>
    </div>
  );
};
