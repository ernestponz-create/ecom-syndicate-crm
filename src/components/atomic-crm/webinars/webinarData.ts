import { getSupabaseClient } from "../providers/supabase/supabase";

export const DEFAULT_MAX_ATTENDEES = 40;
export const DEFAULT_REG_CAP_MULTIPLIER = 2.5;

export type ReadinessDetails = {
  https_ok?: boolean;
  cert_valid?: boolean;
  docker_ok?: boolean;
  browser_ok?: boolean;
  max_occupants?: string | number | null;
  rebuilt?: boolean;
  error?: string | null;
};

export type WebinarSession = {
  id: string;
  starts_at: string;
  timezone: string;
  duration_minutes: number;
  max_attendees: number;
  registration_cap_multiplier: number;
  cancelled_at: string | null;
  readiness_status: "pending" | "passed" | "rebuilding" | "failed" | null;
  readiness_checked_at: string | null;
  readiness_details: ReadinessDetails | null;
  attendance_finalized_at: string | null;
  created_at?: string;
};

export type WebinarRegistration = {
  id: number | string;
  session_id: string;
  contact_id: number | null;
  registrant_name: string | null;
  registrant_email: string | null;
  is_test: boolean;
  attended: boolean | null;
  auto_joined_at: string | null;
  manual_override: boolean;
  is_walk_in: boolean;
  created_at: string;
  // Enriched from missionctrl_contacts for the presenter attendance view
  store_url?: string | null;
  persona?: string | null;
  bottleneck?: string | null;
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
  replay_video_url: string;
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
const DEMO_SETTINGS_KEY = "crm.demo.webinarSettings";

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
    readiness_status: null,
    readiness_checked_at: null,
    readiness_details: null,
    attendance_finalized_at: null,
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
    attended: true,
    auto_joined_at: new Date().toISOString(),
    manual_override: false,
    is_walk_in: false,
    created_at: new Date().toISOString(),
    store_url: "https://example-store.com",
    persona: "plateaued_operator",
    bottleneck: "ads",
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
      "id, starts_at, timezone, duration_minutes, max_attendees, registration_cap_multiplier, cancelled_at, readiness_status, readiness_checked_at, readiness_details, attendance_finalized_at, created_at",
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
      "id, session_id, contact_id, registrant_name, registrant_email, is_test, attended, auto_joined_at, manual_override, is_walk_in, created_at",
    )
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as WebinarRegistration[];
}

export async function loadSessionAttendance(
  sessionId: string,
): Promise<WebinarRegistration[]> {
  if (DEMO) {
    return readDemo(DEMO_REG_KEY, sampleRegistrations).filter(
      (r) => r.session_id === sessionId && !r.is_test,
    );
  }
  const db = getSupabaseClient();
  const { data: regs, error } = await db
    .from("missionctrl_webinar_registrations")
    .select(
      "id, session_id, contact_id, registrant_name, registrant_email, is_test, attended, auto_joined_at, manual_override, is_walk_in, created_at",
    )
    .eq("session_id", sessionId)
    .eq("is_test", false)
    .order("registrant_name", { ascending: true });
  if (error) throw error;

  const list = (regs ?? []) as WebinarRegistration[];
  const contactIds = [
    ...new Set(
      list
        .map((r) => r.contact_id)
        .filter((id): id is number => typeof id === "number"),
    ),
  ];

  const metaByContact = new Map<
    number,
    { store_url: string | null; persona: string | null; bottleneck: string | null }
  >();
  if (contactIds.length > 0) {
    const { data: mcRows } = await db
      .from("missionctrl_contacts")
      .select("contact_id, store_url, persona, bottleneck")
      .in("contact_id", contactIds);
    for (const row of mcRows ?? []) {
      metaByContact.set(Number((row as any).contact_id), {
        store_url: (row as any).store_url ?? null,
        persona: (row as any).persona ?? null,
        bottleneck: (row as any).bottleneck ?? null,
      });
    }
  }

  return list.map((r) => {
    const meta = r.contact_id != null ? metaByContact.get(r.contact_id) : undefined;
    return {
      ...r,
      store_url: meta?.store_url ?? null,
      persona: meta?.persona ?? null,
      bottleneck: meta?.bottleneck ?? null,
    };
  });
}

export async function toggleRegistrationAttendance(
  registrationId: number | string,
  attended: boolean,
) {
  if (DEMO) {
    const regs = readDemo(DEMO_REG_KEY, sampleRegistrations);
    writeDemo(
      DEMO_REG_KEY,
      regs.map((r) =>
        r.id === registrationId ? { ...r, attended, manual_override: true } : r,
      ),
    );
    return;
  }
  const { error } = await getSupabaseClient()
    .from("missionctrl_webinar_registrations")
    .update({ attended, manual_override: true })
    .eq("id", registrationId);
  if (error) throw error;
}

export async function addWalkInAttendee(
  sessionId: string,
  name: string,
  email: string,
) {
  if (DEMO) {
    const regs = readDemo(DEMO_REG_KEY, sampleRegistrations);
    writeDemo(DEMO_REG_KEY, [
      ...regs,
      {
        id: Date.now(),
        session_id: sessionId,
        contact_id: null,
        registrant_name: name.trim() || null,
        registrant_email: email.trim().toLowerCase() || null,
        is_test: false,
        attended: true,
        auto_joined_at: null,
        manual_override: true,
        is_walk_in: true,
        created_at: new Date().toISOString(),
      },
    ]);
    return;
  }
  const { error } = await getSupabaseClient().rpc("missionctrl_add_webinar_walkin", {
    p_session_id: sessionId,
    p_name: name.trim(),
    p_email: email.trim().toLowerCase(),
  });
  if (error) throw error;
}

export async function finalizeSessionAttendance(sessionId: string): Promise<{
  attended_count: number;
  no_show_count: number;
  finalized_at: string;
}> {
  if (DEMO) {
    const now = new Date().toISOString();
    const regs = readDemo(DEMO_REG_KEY, sampleRegistrations);
    let att = 0;
    let ns = 0;
    writeDemo(
      DEMO_REG_KEY,
      regs.map((r) => {
        if (r.session_id !== sessionId) return r;
        const did = Boolean(r.attended);
        if (did) att++;
        else ns++;
        return { ...r, attended: did };
      }),
    );
    const sessions = readDemo(DEMO_KEY, sampleSessions);
    writeDemo(
      DEMO_KEY,
      sessions.map((s) =>
        s.id === sessionId ? { ...s, attendance_finalized_at: now } : s,
      ),
    );
    return { attended_count: att, no_show_count: ns, finalized_at: now };
  }
  const { data, error } = await getSupabaseClient().rpc(
    "missionctrl_finalize_webinar_attendance",
    { p_session_id: sessionId },
  );
  if (error) throw error;
  return data as {
    attended_count: number;
    no_show_count: number;
    finalized_at: string;
  };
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
    return readDemo(DEMO_SETTINGS_KEY, () => ({
      real_reminders_enabled: false,
      server_automation_enabled: true,
      replay_video_url: "",
    }));
  }
  const { data, error } = await getSupabaseClient()
    .from("missionctrl_webinar_settings")
    .select("real_reminders_enabled, server_automation_enabled, replay_video_url")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw error;
  return (
    (data as WebinarSettings | null) ?? {
      real_reminders_enabled: false,
      server_automation_enabled: true,
      replay_video_url: "",
    }
  );
}

export async function saveReplayVideoUrl(url: string, admin: boolean) {
  if (!admin) throw new Error("Only admins can change the replay video link");
  const trimmed = url.trim();
  if (trimmed && !/^https?:\/\//i.test(trimmed)) {
    throw new Error("Replay link must start with https:// or http://");
  }
  if (DEMO) {
    const cur = readDemo(DEMO_SETTINGS_KEY, () => ({
      real_reminders_enabled: false,
      server_automation_enabled: true,
      replay_video_url: "",
    }));
    writeDemo(DEMO_SETTINGS_KEY, { ...cur, replay_video_url: trimmed });
    return;
  }
  const { error } = await getSupabaseClient()
    .from("missionctrl_webinar_settings")
    .update({ replay_video_url: trimmed, updated_at: new Date().toISOString() })
    .eq("id", 1);
  if (error) throw error;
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
          s.id === row.id ? { ...s, ...row } : s,
        ),
      );
    } else {
      writeDemo(DEMO_KEY, [
        ...sessions,
        {
          id: crypto.randomUUID(),
          ...row,
          cancelled_at: null,
          readiness_status: null,
          readiness_checked_at: null,
          readiness_details: null,
          attendance_finalized_at: null,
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
    ? await db.from("missionctrl_webinar_sessions").update(payload).eq("id", row.id)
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
