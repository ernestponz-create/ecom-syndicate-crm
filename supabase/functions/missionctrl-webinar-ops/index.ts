// Automated Jitsi webinar server lifecycle controller.
// Called by pg_cron every 5 minutes (action: "tick") and by the private GitHub Actions
// workflow (action: "callback") after Vultr spin-up or teardown.
// Auth: header x-cron-secret must match WEBINAR_CRON_SECRET.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";

const ROOM_URL = "https://meet.missionctrl.pro/missionctrl-webinar";
const ALERT_EMAIL = "gavriel@ecomsyndicatehq.com";
const FROM_EMAIL = "team@ecomsyndicatehq.com";
const GH_REPO = "ernestponz-create/future-vista-metrics";
const GH_WORKFLOW = "webinar-server.yml";
const SPINUP_LEAD_MIN = 30; // Spin up 30 min before start so cert & Jitsi are ready >= 15 min before start
const TEARDOWN_AFTER_END_MIN = 30; // Destroy 30 min after last active/overlapping session ends
const HEALTH_CHECK_LEAD_MIN = 12; // Run health check ~10 min before start
const HOST_HEADROOM = 5; // Extra room slots for host & co-hosts beyond max_attendees

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const safeEq = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

async function dispatchWorkflow(action: "up" | "down", maxParticipants: number, sessionIds: string[]) {
  const token = Deno.env.get("GH_WORKFLOW_TOKEN") ?? "";
  if (!token) throw new Error("GH_WORKFLOW_TOKEN missing");
  const res = await fetch(
    `https://api.github.com/repos/${GH_REPO}/actions/workflows/${GH_WORKFLOW}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          action,
          max_participants: String(maxParticipants),
          session_ids: sessionIds.join(","),
        },
      }),
    },
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`GitHub dispatch failed (${res.status}): ${txt.slice(0, 300)}`);
  }
}

async function checkRoomHttps(): Promise<{ ok: boolean; status?: number; error?: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(ROOM_URL, { method: "GET", signal: ctrl.signal });
    return { ok: res.ok, status: res.status, error: res.ok ? undefined : `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: String(e) };
  } finally {
    clearTimeout(timer);
  }
}

async function sendAlertEmail(subject: string, text: string) {
  const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  if (!apiKey) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `MissionCtrl Ops <${FROM_EMAIL}>`,
      to: [ALERT_EMAIL],
      subject,
      text,
    }),
  }).catch((e) => console.error("Alert email failed", String(e)));
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const expected = Deno.env.get("WEBINAR_CRON_SECRET") ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!expected || !safeEq(provided, expected)) {
    return json(401, { error: "Unauthorized" });
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const action = String(body.action || "tick");

  // Callback from GitHub Actions workflow after up/down
  if (action === "callback") {
    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (typeof body.status === "string") patch.status = body.status;
    if ("vultr_instance_id" in body) patch.vultr_instance_id = body.vultr_instance_id ?? null;
    if ("ipv4" in body) patch.ipv4 = body.ipv4 ?? null;
    if (typeof body.max_participants === "number") patch.max_participants = body.max_participants;
    if (typeof body.last_action === "string") patch.last_action = body.last_action;
    if ("last_error" in body) patch.last_error = body.last_error ?? null;
    if (body.status === "up") patch.ready_at = new Date().toISOString();
    if (body.status === "down") {
      patch.active_session_ids = [];
      patch.started_at = null;
      patch.ready_at = null;
      patch.last_health_ok = null;
    }

    if (typeof body.attendance_csv === "string" && body.attendance_csv.trim()) {
      const lines = body.attendance_csv.trim().split(/\r?\n/);
      const rowCount = Math.max(0, lines.length - 1);
      const sids = Array.isArray(body.session_ids)
        ? body.session_ids.map(String).filter(Boolean)
        : [];
      await db.from("missionctrl_webinar_attendance_logs").insert({
        session_ids: sids,
        vultr_instance_id: typeof body.vultr_instance_id === "string" ? body.vultr_instance_id : null,
        row_count: rowCount,
        csv_content: body.attendance_csv,
      });
    }

    const { error } = await db
      .from("missionctrl_webinar_server_state")
      .update(patch)
      .eq("id", 1);
    if (error) return json(500, { error: error.message });
    return json(200, { ok: true, updated: patch });
  }

  // Regular tick
  const { data: settings } = await db
    .from("missionctrl_webinar_settings")
    .select("server_automation_enabled")
    .eq("id", 1)
    .maybeSingle();

  if (!settings?.server_automation_enabled && body.force !== true) {
    return json(200, { ok: true, skipped: "server_automation_disabled" });
  }

  const { data: state } = await db
    .from("missionctrl_webinar_server_state")
    .select("*")
    .eq("id", 1)
    .single();

  const nowMs = Date.now();
  const { data: sessions, error: sessErr } = await db
    .from("missionctrl_webinar_sessions")
    .select("id, starts_at, timezone, duration_minutes, max_attendees, cancelled_at")
    .is("cancelled_at", null)
    .order("starts_at", { ascending: true });

  if (sessErr) return json(500, { error: sessErr.message });

  // Sessions whose active server window includes now:
  // [starts_at - SPINUP_LEAD_MIN, starts_at + duration + TEARDOWN_AFTER_END_MIN]
  const activeSessions = (sessions ?? []).filter((s: any) => {
    const startMs = new Date(s.starts_at).getTime();
    const endMs = startMs + s.duration_minutes * 60_000;
    return nowMs >= startMs - SPINUP_LEAD_MIN * 60_000 && nowMs <= endMs + TEARDOWN_AFTER_END_MIN * 60_000;
  });

  // Also check if another session starts within 45 min (back-to-back / overlapping -> keep shared server alive!)
  const keepAliveSessions = (sessions ?? []).filter((s: any) => {
    const startMs = new Date(s.starts_at).getTime();
    const endMs = startMs + s.duration_minutes * 60_000;
    return nowMs >= startMs - 45 * 60_000 && nowMs <= endMs + TEARDOWN_AFTER_END_MIN * 60_000;
  });

  const activeIds = activeSessions.map((s: any) => s.id);
  const maxAttendees = activeSessions.reduce(
    (m: number, s: any) => Math.max(m, Number(s.max_attendees || 40)),
    40,
  );
  const maxParticipants = maxAttendees + HOST_HEADROOM;

  // 1) SPIN UP
  if (activeSessions.length > 0 && state.status === "down") {
    try {
      await db
        .from("missionctrl_webinar_server_state")
        .update({
          status: "starting",
          active_session_ids: activeIds,
          max_participants: maxParticipants,
          started_at: new Date().toISOString(),
          last_action: "dispatch_up",
          last_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      await dispatchWorkflow("up", maxParticipants, activeIds);
      return json(200, { ok: true, action: "dispatched_up", active_session_ids: activeIds, max_participants: maxParticipants });
    } catch (e) {
      await db
        .from("missionctrl_webinar_server_state")
        .update({
          status: "error",
          last_error: String(e),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      await sendAlertEmail(
        "[MissionCtrl] Webinar server spin-up failed",
        `Failed to dispatch Jitsi webinar server spin-up:\n${String(e)}`,
      );
      return json(500, { ok: false, error: String(e) });
    }
  }

  // 2) HEALTH CHECK (~10 minutes before start, or while starting)
  const soonestStarting = activeSessions.find((s: any) => {
    const msUntil = new Date(s.starts_at).getTime() - nowMs;
    return msUntil <= HEALTH_CHECK_LEAD_MIN * 60_000 && msUntil >= -15 * 60_000;
  });

  if (
    (state.status === "starting" || state.status === "up") &&
    activeSessions.length > 0
  ) {
    let check = await checkRoomHttps();
    const isCriticalWindow = Boolean(soonestStarting);

    if (!check.ok && isCriticalWindow) {
      // Retry once after 10 seconds
      await new Promise((r) => setTimeout(r, 10_000));
      check = await checkRoomHttps();
    }

    const patch: Record<string, unknown> = {
      active_session_ids: activeIds,
      last_health_check_at: new Date().toISOString(),
      last_health_ok: check.ok,
      updated_at: new Date().toISOString(),
    };
    if (check.ok) {
      patch.status = "up";
      if (!state.ready_at) patch.ready_at = new Date().toISOString();
      patch.last_error = null;
    } else if (isCriticalWindow) {
      patch.last_error = check.error ?? "Health check failed";
      const windowKey = soonestStarting.starts_at;
      const alreadyAlerted =
        state.health_alert_sent_for_window &&
        new Date(state.health_alert_sent_for_window).toISOString() === new Date(windowKey).toISOString();
      if (!alreadyAlerted) {
        patch.health_alert_sent_for_window = windowKey;
        await sendAlertEmail(
          "[MissionCtrl ALERT] Webinar server not reachable 10 min before start",
          [
            `The Jitsi webinar room (${ROOM_URL}) failed its health check twice before the session starting at ${soonestStarting.starts_at}.`,
            "",
            `Server status: ${state.status}`,
            `Vultr instance: ${state.vultr_instance_id || "unknown"}`,
            `IPv4: ${state.ipv4 || "unknown"}`,
            `Error: ${check.error || "unreachable"}`,
          ].join("\n"),
        );
      }
    }

    await db.from("missionctrl_webinar_server_state").update(patch).eq("id", 1);
    return json(200, { ok: true, action: "health_check", healthy: check.ok, detail: check });
  }

  // 3) TEAR DOWN (no active or back-to-back sessions remaining, or all cancelled)
  if (keepAliveSessions.length === 0 && (state.status === "up" || state.status === "starting" || state.status === "error")) {
    try {
      await db
        .from("missionctrl_webinar_server_state")
        .update({
          status: "stopping",
          last_action: "dispatch_down",
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      await dispatchWorkflow("down", state.max_participants ?? 45, state.active_session_ids ?? []);
      return json(200, { ok: true, action: "dispatched_down" });
    } catch (e) {
      await db
        .from("missionctrl_webinar_server_state")
        .update({
          status: "error",
          last_error: String(e),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      await sendAlertEmail(
        "[MissionCtrl] Webinar server teardown failed — check Vultr billing",
        `Failed to dispatch Jitsi webinar server teardown:\n${String(e)}\nInstance ID: ${state.vultr_instance_id || "unknown"}`,
      );
      return json(500, { ok: false, error: String(e) });
    }
  }

  return json(200, { ok: true, action: "noop", status: state.status, active_sessions: activeIds.length });
});
