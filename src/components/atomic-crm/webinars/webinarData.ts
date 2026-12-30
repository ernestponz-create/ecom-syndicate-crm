import { getSupabaseClient } from "../providers/supabase/supabase";

export const DEFAULT_MAX_ATTENDEES = 40;
export const DEFAULT_REG_CAP_MULTIPLIER = 2.5;

export type WebinarSession = {
  id: string;
  starts_at: string;
  timezone: string;
  duration_minutes: number;
  max_attendees: number;
  registration_cap_multiplier: number;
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

export type WebinarServerState = {
  status: "down" | "starting" | "up" | "stopping" | "error";
  vultr_instance_id: string | null;
  ipv4: string | null;
  max_participants: number | null;
  active_session_ids: string[];
  last_health_check_at: string | null;
  last_health_ok: boolean | null;
  last_error: string | null;
  updated_at: string;
};

export type WebinarSettings = {
  real_reminders_enabled: boolean;
  server_automation_enabled: boolean;
  sms_from_number: string;
};

export function registrationCap(
  maxAttendees?: number | null,
  multiplier?: number | null,
): number {
  const max =
    typeof maxAttendees === "number" && Number.isFinite(maxAttendees) && maxAttendees >= 1
      ? maxAttendees
      : DEFAULT_MAX_ATTENDEES;
  const mult =
    typeof multiplier === "number" && Number.isFinite(multiplier) && multiplier >= 1
      ? multiplier
      : DEFAULT_REG_CAP_MULTIPLIER;
  return Math.max(1, Math.ceil(max * mult));
}

export function sessionServerBadge(
  session: WebinarSession,
  serverState: WebinarServerState | null,
  automationEnabled: boolean,
  nowMs = Date.now(),
): { label: string; variant: "default" | "secondary" | "outline" | "destructive" } {
  if (session.cancelled_at) return { label: "Down", variant: "secondary" };
  const startMs = new Date(session.starts_at).getTime();
  const endMs = startMs + session.duration_minutes * 60_000;
  const isActive = serverState?.active_session_ids?.includes(session.id);

  if (isActive && serverState) {
    if (serverState.status === "up") return { label: "Up", variant: "default" };
    if (serverState.status === "starting") return { label: "Starting", variant: "outline" };
    if (serverState.status === "stopping") return { label: "Stopping", variant: "outline" };
    if (serverState.status === "error") return { label: "Error", variant: "destructive" };
  }
  if (nowMs > endMs + 30 * 60_000) return { label: "Down", variant: "secondary" };
  if (automationEnabled) return { label: "Scheduled", variant: "outline" };
  return { label: "Off", variant: "secondary" };
}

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
    max_attendees: DEFAULT_MAX_ATTENDEES,
    registration_cap_multiplier: DEFAULT_REG_CAP_MULTIPLIER,
    cancelled_at: null,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    starts_at: hoursFromNow(24 * 9),
    timezone: "Asia/Jerusalem",
    duration_minutes: 75,
    max_attendees: DEFAULT_MAX_ATTENDEES,
    registration_cap_multiplier: DEFAULT_REG_CAP_MULTIPLIER,
    cancelled_at: null,
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    starts_at: hoursFromNow(-24 * 12),
    timezone: "America/New_York",
    duration_minutes: 60,
    max_attendees: DEFAULT_MAX_ATTENDEES,
    registration_cap_multiplier: DEFAULT_REG_CAP_MULTIPLIER,
    cancelled_at: null,
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    starts_at: hoursFromNow(24 * 3),
    timezone: "America/Chicago",
    duration_minutes: 45,
    max_attendees: DEFAULT_MAX_ATTENDEES,
    registration_cap_multiplier: DEFAULT_REG_CAP_MULTIPLIER,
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
      "id, starts_at, timezone, duration_minutes, max_attendees, registration_cap_multiplier, cancelled_at, created_at",
    )
    .order("starts_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row: any) => ({
    ...row,
    max_attendees: Number(row.max_attendees ?? DEFAULT_MAX_ATTENDEES),
    registration_cap_multiplier: Number(
      row.registration_cap_multiplier ?? DEFAULT_REG_CAP_MULTIPLIER,
    ),
  })) as WebinarSession[];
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

export async function loadServerState(): Promise<WebinarServerState | null> {
  if (DEMO) {
    return {
      status: "down",
      vultr_instance_id: null,
      ipv4: null,
      max_participants: null,
      active_session_ids: [],
      last_health_check_at: null,
      last_health_ok: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    };
  }
  const { data, error } = await getSupabaseClient()
    .from("missionctrl_webinar_server_state")
    .select(
      "status, vultr_instance_id, ipv4, max_participants, active_session_ids, last_health_check_at, last_health_ok, last_error, updated_at",
    )
    .eq("id", 1)
    .maybeSingle();
  if (error) throw error;
  return (data ?? null) as WebinarServerState | null;
}

export async function loadWebinarSettings(): Promise<WebinarSettings> {
  if (DEMO) {
    return {
      real_reminders_enabled: false,
      server_automation_enabled: true,
      sms_from_number: "+13072187770",
    };
  }
  const { data, error } = await getSupabaseClient()
    .from("missionctrl_webinar_settings")
    .select("real_reminders_enabled, server_automation_enabled, sms_from_number")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw error;
  return (
    (data as WebinarSettings | null) ?? {
      real_reminders_enabled: false,
      server_automation_enabled: true,
      sms_from_number: "+13072187770",
    }
  );
}

export async function loadReminderCounts(): Promise<Record<string, number>> {
  if (DEMO) return {};
  const { data, error } = await getSupabaseClient()
    .from("missionctrl_webinar_reminders")
    .select("session_id")
    .eq("status", "sent")
    .eq("is_test", false);
  if (error) throw error;
  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    const sid = String((row as any).session_id);
    counts[sid] = (counts[sid] ?? 0) + 1;
  }
  return counts;
}

export async function saveSession(
  row: {
    id?: string;
    starts_at: string;
    timezone: string;
    duration_minutes: number;
    max_attendees: number;
    registration_cap_multiplier: number;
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
                max_attendees: row.max_attendees,
                registration_cap_multiplier: row.registration_cap_multiplier,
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
          max_attendees: row.max_attendees,
          registration_cap_multiplier: row.registration_cap_multiplier,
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
    max_attendees: row.max_attendees,
    registration_cap_multiplier: row.registration_cap_multiplier,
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
): number {
  return registrations.filter((r) => r.session_id === sessionId && !r.is_test)
    .length;
}

export function sortSessions(sessions: WebinarSession[], nowMs = Date.now()) {
  const upcoming: WebinarSession[] = [];
  const past: WebinarSession[] = [];
  for (const s of sessions) {
    if (!s.cancelled_at && new Date(s.starts_at).getTime() > nowMs) {
      upcoming.push(s);
    } else {
      past.push(s);
    }
  }
  upcoming.sort(
    (a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
  );
  past.sort(
    (a, b) => new Date(b.starts_at).getTime() - new Date(a.starts_at).getTime(),
  );
  return { upcoming, past };
}
