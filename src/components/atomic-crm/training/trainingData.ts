import { useQuery } from "@tanstack/react-query";
import { getSupabaseClient } from "../providers/supabase/supabase";

export type TrainingSlot = {
  id: number;
  title: string;
  starts_at: string;
  timezone: string;
  capacity: number;
  seats_taken: number;
  join_link: string | null;
  room_size: number;
  status: "open" | "closed" | "canceled";
  is_test: boolean;
  notes: string | null;
};

export type TrainingRoom = {
  id: number;
  slot_id: number;
  room_number: number;
  name: string;
  rep_id: number | null;
  sales: { first_name: string | null; last_name: string | null } | null;
};

export const OUTCOMES = [
  { value: "interested", label: "Interested" },
  { value: "follow_up", label: "Follow-up" },
  { value: "not_a_fit", label: "Not a fit" },
  { value: "sold", label: "Sold" },
  { value: "no_show", label: "No-show" },
] as const;
export type Outcome = (typeof OUTCOMES)[number]["value"];

export type TrainingEnrollment = {
  id: number;
  slot_id: number;
  contact_id: number;
  room_id: number | null;
  status: "joined" | "canceled";
  outcome: Outcome | null;
  outcome_notes: string | null;
  joined_at: string;
  contacts: {
    first_name: string | null;
    last_name: string | null;
    phone_jsonb: { number?: string }[] | null;
  } | null;
};

export type TrainingRep = {
  id: number;
  first_name: string | null;
  last_name: string | null;
  administrator: boolean;
  disabled: boolean;
};

export const TRAINING_KEYS = {
  slots: ["training_slots"],
  rooms: ["training_rooms"],
  enrollments: ["training_enrollments"],
  reps: ["training_reps"],
};

/** Suggested default schedule only. Nothing is scheduled from this. */
export const SUGGESTED_SCHEDULE =
  "2 sessions a week, 10 AM to 1 PM ET (5 to 8 PM Israel). That is the window when leads actually answered calls (17:00 to 19:59 Israel time).";

export const useTrainingSlots = () =>
  useQuery({
    queryKey: TRAINING_KEYS.slots,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("training_slots")
        .select("*")
        .order("starts_at");
      if (error) throw error;
      return (data ?? []) as TrainingSlot[];
    },
  });

export const useTrainingRooms = () =>
  useQuery({
    queryKey: TRAINING_KEYS.rooms,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("training_rooms")
        .select("*, sales(first_name, last_name)")
        .order("slot_id")
        .order("room_number");
      if (error) throw error;
      return (data ?? []) as unknown as TrainingRoom[];
    },
  });

export const useTrainingEnrollments = () =>
  useQuery({
    queryKey: TRAINING_KEYS.enrollments,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("training_enrollments")
        .select(
          "id, slot_id, contact_id, room_id, status, outcome, outcome_notes, joined_at, contacts(first_name, last_name, phone_jsonb)",
        )
        .eq("status", "joined")
        .order("joined_at");
      if (error) throw error;
      return (data ?? []) as unknown as TrainingEnrollment[];
    },
  });

export const useTrainingReps = () =>
  useQuery({
    queryKey: TRAINING_KEYS.reps,
    queryFn: async () => {
      const { data, error } = await getSupabaseClient()
        .from("sales")
        .select("id, first_name, last_name, administrator, disabled")
        .eq("disabled", false)
        .order("first_name");
      if (error) throw error;
      return (data ?? []) as TrainingRep[];
    },
    staleTime: 5 * 60_000,
  });

export const repName = (
  r: { first_name?: string | null; last_name?: string | null } | null,
) => [r?.first_name, r?.last_name].filter(Boolean).join(" ");

export function formatSlotTime(iso: string, tz: string) {
  try {
    return new Date(iso).toLocaleString("en-US", {
      timeZone: tz,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
  } catch {
    return iso;
  }
}

/** "2026-12-15T10:00" typed in zone tz -> ISO instant. */
export function zonedLocalToIso(local: string, tz: string): string {
  const [d, t] = local.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, da, h, mi);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(new Date(guess));
  const g = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const asIfUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
  return new Date(guess - (asIfUtc - guess)).toISOString();
}

export function safeHttpUrl(u?: string | null): string | null {
  if (!u) return null;
  try {
    const x = new URL(u.trim());
    return x.protocol === "https:" || x.protocol === "http:" ? x.href : null;
  } catch {
    return null;
  }
}

export const isOpenFuture = (s: TrainingSlot) =>
  s.status === "open" && Date.parse(s.starts_at) > Date.now();
