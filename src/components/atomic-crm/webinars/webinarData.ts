import { getSupabaseClient } from "../providers/supabase/supabase";

export type WebinarSession = {
  id: string;
  starts_at: string;
  timezone: string;
  duration_minutes: number;
  cancelled_at: string | null;
  created_at?: string;
};

export type WebinarRegistration = {
  id: number | string;
  session_id: string;
  contact_id: number | null;
  registrant_name: string | null;
  registrant_email: string | null;
  is_test: boolean;
  created_at: string;
};

const DEMO = import.meta.env.VITE_IS_DEMO === "true";
const DEMO_KEY = "crm.demo.webinarSessions";
const DEMO_REG_KEY = "crm.demo.webinarRegistrations";

const hoursFromNow = (hours: number) =>
  new Date(Date.now() + hours * 3600_000).toISOString();

const sampleSessions = (): WebinarSession[] => [
  {
    id: "11111111-1111-4111-8111-111111111111",
    starts_at: hoursFromNow(48),
    timezone: "America/New_York",
    duration_minutes: 60,
    cancelled_at: null,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    starts_at: hoursFromNow(24 * 9),
    timezone: "Asia/Jerusalem",
    duration_minutes: 75,
    cancelled_at: null,
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    starts_at: hoursFromNow(-24 * 12),
    timezone: "America/New_York",
    duration_minutes: 60,
    cancelled_at: null,
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    starts_at: hoursFromNow(24 * 3),
    timezone: "America/Chicago",
    duration_minutes: 45,
    cancelled_at: new Date().toISOString(),
  },
];

const sampleRegistrations = (): WebinarRegistration[] => [
  {
    id: 1,
    session_id: "11111111-1111-4111-8111-111111111111",
    contact_id: 1,
    registrant_name: "Alex Rivera",
    registrant_email: "alex@example-store.com",
    is_test: false,
    created_at: new Date().toISOString(),
  },
  {
    id: 2,
    session_id: "11111111-1111-4111-8111-111111111111",
    contact_id: 2,
    registrant_name: "Sam Chen",
    registrant_email: "sam@example-store.com",
    is_test: false,
    created_at: new Date().toISOString(),
  },
  {
    id: 3,
    session_id: "11111111-1111-4111-8111-111111111111",
    contact_id: 3,
    registrant_name: "Test Registration",
    registrant_email: "qk8ek9bb+mctest@mail.grokbot.com",
    is_test: true,
    created_at: new Date().toISOString(),
  },
];

function readDemo<T>(key: string, fallback: () => T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    // ignore
  }
  const value = fallback();
  localStorage.setItem(key, JSON.stringify(value));
  return value;
}

function writeDemo(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}

export async function loadSessions(): Promise<WebinarSession[]> {
  if (DEMO) return readDemo(DEMO_KEY, sampleSessions);
  const { data, error } = await getSupabaseClient()
    .from("missionctrl_webinar_sessions")
    .select(
      "id, starts_at, timezone, duration_minutes, cancelled_at, created_at",
    )
    .order("starts_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as WebinarSession[];
}

export async function loadRegistrations(): Promise<WebinarRegistration[]> {
  if (DEMO) return readDemo(DEMO_REG_KEY, sampleRegistrations);
  const { data, error } = await getSupabaseClient()
    .from("missionctrl_webinar_registrations")
    .select(
      "id, session_id, contact_id, registrant_name, registrant_email, is_test, created_at",
    )
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as WebinarRegistration[];
}

export async function saveSession(
  row: {
    id?: string;
    starts_at: string;
    timezone: string;
    duration_minutes: number;
  },
  admin: boolean,
) {
  if (!admin) throw new Error("Only admins can change webinar sessions");
  if (DEMO) {
    const sessions = readDemo(DEMO_KEY, sampleSessions);
    if (row.id) {
      writeDemo(
        DEMO_KEY,
        sessions.map((s) =>
          s.id === row.id
            ? {
                ...s,
                starts_at: row.starts_at,
                timezone: row.timezone,
                duration_minutes: row.duration_minutes,
              }
            : s,
        ),
      );
    } else {
      writeDemo(DEMO_KEY, [
        ...sessions,
        {
          id: crypto.randomUUID(),
          starts_at: row.starts_at,
          timezone: row.timezone,
          duration_minutes: row.duration_minutes,
          cancelled_at: null,
        },
      ]);
    }
    return;
  }
  const db = getSupabaseClient();
  const payload = {
    starts_at: row.starts_at,
    timezone: row.timezone,
    duration_minutes: row.duration_minutes,
  };
  const { error } = row.id
    ? await db
        .from("missionctrl_webinar_sessions")
        .update(payload)
        .eq("id", row.id)
    : await db.from("missionctrl_webinar_sessions").insert(payload);
  if (error) throw error;
}

export async function cancelSession(id: string, admin: boolean) {
  if (!admin) throw new Error("Only admins can change webinar sessions");
  if (DEMO) {
    const sessions = readDemo(DEMO_KEY, sampleSessions);
    writeDemo(
      DEMO_KEY,
      sessions.map((s) =>
        s.id === id ? { ...s, cancelled_at: new Date().toISOString() } : s,
      ),
    );
    return;
  }
  const { error } = await getSupabaseClient()
    .from("missionctrl_webinar_sessions")
    .update({ cancelled_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export function liveRegistrationCount(
  registrations: WebinarRegistration[],
  sessionId: string,
) {
  return registrations.filter((r) => r.session_id === sessionId && !r.is_test)
    .length;
}

export function sortSessions(sessions: WebinarSession[], now = Date.now()) {
  const upcoming = sessions
    .filter((s) => new Date(s.starts_at).getTime() >= now)
    .sort(
      (a, b) =>
        new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
    );
  const past = sessions
    .filter((s) => new Date(s.starts_at).getTime() < now)
    .sort(
      (a, b) =>
        new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime(),
    );
  return { upcoming, past };
}
