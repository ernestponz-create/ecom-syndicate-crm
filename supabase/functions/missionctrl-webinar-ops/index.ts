// Automated Jitsi webinar server lifecycle & readiness controller.
// Schedule:
//   - Spin up 60 minutes before session start
//   - Automated readiness test at ~40 minutes before start (HTTPS, valid TLS cert,
//     Docker service health, Prosody muc_max_occupants, headless browser join check)
//   - If readiness test fails -> immediately rebuild server once while there's still time, then re-test
//   - If still failing 20 minutes before start -> alert gavriel@ecomsyndicatehq.com
//   - Tear down 30 minutes after last overlapping/back-to-back session ends (or on cancel)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";

const ROOM_URL = "https://meet.missionctrl.pro/missionctrl-webinar";
const ALERT_EMAIL = "gavriel@ecomsyndicatehq.com";
const FROM_EMAIL = "team@ecomsyndicatehq.com";
const GH_REPO = "ernestponz-create/future-vista-metrics";
const GH_WORKFLOW = "webinar-server.yml";
const SPINUP_LEAD_MIN = 60;
const READINESS_TEST_LEAD_MIN = 43; // triggers at ~40 min before start
const CRITICAL_ALERT_LEAD_MIN = 20;
const TEARDOWN_AFTER_END_MIN = 30;
const HOST_HEADROOM = 5;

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

async function dispatchWorkflow(
  action: "up" | "test" | "rebuild" | "down",
  maxParticipants: number,
  sessionIds: string[],
) {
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
    throw new Error(`GitHub dispatch (${action}) failed (${res.status}): ${txt.slice(0, 300)}`);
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

  // 1) Callback from GitHub Actions after up / rebuild / down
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
        export_ok: true,
      });
    }

    const { error } = await db
      .from("missionctrl_webinar_server_state")
      .update(patch)
      .eq("id", 1);
    if (error) return json(500, { error: error.message });
    return json(200, { ok: true, updated: patch });
  }

  // 2) Readiness test callback from GitHub Actions (action: "test")
  if (action === "readiness_callback") {
    const passed = body.passed === true;
    const details = (body.details && typeof body.details === "object") ? body.details : {};
    const sids = Array.isArray(body.session_ids) ? body.session_ids.map(String).filter(Boolean) : [];
    const nowIso = new Date().toISOString();

    const { data: state } = await db
      .from("missionctrl_webinar_server_state")
      .select("*")
      .eq("id", 1)
      .single();

    const targetIds = sids.length > 0 ? sids : (state?.active_session_ids ?? []);
    const { data: activeSess } = targetIds.length
      ? await db
          .from("missionctrl_webinar_sessions")
          .select("id, starts_at, max_attendees")
          .in("id", targetIds)
          .order("starts_at", { ascending: true })
      : { data: [] };

    const soonest = (activeSess ?? [])[0];
    const msUntil = soonest ? new Date(soonest.starts_at).getTime() - Date.now() : 0;
    const alreadyRebuilt =
      soonest &&
      state?.rebuild_attempted_for_window &&
      new Date(state.rebuild_attempted_for_window).toISOString() === new Date(soonest.starts_at).toISOString();

    let nextReadinessStatus: "passed" | "rebuilding" | "failed" = passed ? "passed" : "failed";
    let rebuiltNow = false;

    if (!passed && soonest && !alreadyRebuilt && msUntil > CRITICAL_ALERT_LEAD_MIN * 60_000) {
      // Rebuild immediately while there is still time before the webinar!
      nextReadinessStatus = "rebuilding";
      rebuiltNow = true;
      const maxP = state?.max_participants ?? (Number(soonest.max_attendees || 25) + HOST_HEADROOM);
      await db
        .from("missionctrl_webinar_server_state")
        .update({
          status: "starting",
          rebuild_attempted_for_window: soonest.starts_at,
          last_health_check_at: nowIso,
          last_health_ok: false,
          last_action: "dispatch_rebuild",
          last_error: String((details as any).error || "Readiness test failed; rebuilding"),
          updated_at: nowIso,
        })
        .eq("id", 1);
      await dispatchWorkflow("rebuild", maxP, targetIds);
    } else {
      await db
        .from("missionctrl_webinar_server_state")
        .update({
          status: passed ? "up" : state?.status ?? "error",
          ready_at: passed ? (state?.ready_at ?? nowIso) : state?.ready_at,
          last_health_check_at: nowIso,
          last_health_ok: passed,
          last_action: passed ? "readiness_passed" : "readiness_failed",
          last_error: passed ? null : String((details as any).error || "Readiness test failed"),
          updated_at: nowIso,
        })
        .eq("id", 1);
    }

    if (targetIds.length > 0) {
      await db
        .from("missionctrl_webinar_sessions")
        .update({
          readiness_status: nextReadinessStatus,
          readiness_checked_at: nowIso,
          readiness_details: { ...details, rebuilt: rebuiltNow || Boolean(alreadyRebuilt) },
        })
        .in("id", targetIds);
    }

    // If still failing within 20 minutes of start (or after rebuild), alert Gavriel!
    if (!passed && !rebuiltNow && soonest) {
      const alreadyAlerted =
        state?.health_alert_sent_for_window &&
        new Date(state.health_alert_sent_for_window).toISOString() === new Date(soonest.starts_at).toISOString();
      if (!alreadyAlerted) {
        await db
          .from("missionctrl_webinar_server_state")
          .update({ health_alert_sent_for_window: soonest.starts_at, updated_at: nowIso })
          .eq("id", 1);
        await sendAlertEmail(
          "[MissionCtrl ALERT] Webinar server readiness check failed",
          [
            `The automated readiness test for ${ROOM_URL} failed before the session starting at ${soonest.starts_at}.`,
            "",
            `Vultr instance: ${state?.vultr_instance_id || "unknown"}`,
            `IPv4: ${state?.ipv4 || "unknown"}`,
            `Details: ${JSON.stringify(details)}`,
          ].join("\n"),
        );
      }
    }

    return json(200, { ok: true, readiness_status: nextReadinessStatus, rebuilt: rebuiltNow });
  }

  // 3) Regular 5-minute cron tick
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
    .select("id, starts_at, timezone, duration_minutes, max_attendees, cancelled_at, readiness_status, readiness_checked_at")
    .is("cancelled_at", null)
    .order("starts_at", { ascending: true });

  if (sessErr) return json(500, { error: sessErr.message });

  const activeSessions = (sessions ?? []).filter((s: any) => {
    const startMs = new Date(s.starts_at).getTime();
    const endMs = startMs + s.duration_minutes * 60_000;
    return nowMs >= startMs - SPINUP_LEAD_MIN * 60_000 && nowMs <= endMs + TEARDOWN_AFTER_END_MIN * 60_000;
  });

  const keepAliveSessions = (sessions ?? []).filter((s: any) => {
    const startMs = new Date(s.starts_at).getTime();
    const endMs = startMs + s.duration_minutes * 60_000;
    return nowMs >= startMs - (SPINUP_LEAD_MIN + 15) * 60_000 && nowMs <= endMs + TEARDOWN_AFTER_END_MIN * 60_000;
  });

  const activeIds = activeSessions.map((s: any) => s.id);
  const maxAttendees = activeSessions.reduce(
    (m: number, s: any) => Math.max(m, Number(s.max_attendees || 25)),
    25,
  );
  const maxParticipants = maxAttendees + HOST_HEADROOM;

  // A) SPIN UP (~60 minutes before start)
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
      await db
        .from("missionctrl_webinar_sessions")
        .update({ readiness_status: "pending" })
        .in("id", activeIds);
      await dispatchWorkflow("up", maxParticipants, activeIds);
      return json(200, { ok: true, action: "dispatched_up", active_session_ids: activeIds, max_participants: maxParticipants });
    } catch (e) {
      await db
        .from("missionctrl_webinar_server_state")
        .update({ status: "error", last_error: String(e), updated_at: new Date().toISOString() })
        .eq("id", 1);
      await sendAlertEmail(
        "[MissionCtrl] Webinar server spin-up failed",
        `Failed to dispatch Jitsi webinar server spin-up:\n${String(e)}`,
      );
      return json(500, { ok: false, error: String(e) });
    }
  }

  // B) AUTOMATED READINESS TEST (~40 minutes before start, or re-test after rebuild)
  const soonest = activeSessions[0];
  if (soonest && (state.status === "starting" || state.status === "up")) {
    const msUntil = new Date(soonest.starts_at).getTime() - nowMs;
    const lastCheckMs = soonest.readiness_checked_at ? new Date(soonest.readiness_checked_at).getTime() : 0;
    const minsSinceCheck = (nowMs - lastCheckMs) / 60_000;
    const needsTest =
      msUntil <= READINESS_TEST_LEAD_MIN * 60_000 &&
      msUntil >= 5 * 60_000 &&
      soonest.readiness_status !== "passed" &&
      minsSinceCheck >= 8;

    if (needsTest) {
      await dispatchWorkflow("test", maxParticipants, activeIds);
      await db
        .from("missionctrl_webinar_server_state")
        .update({ active_session_ids: activeIds, last_action: "dispatch_test", updated_at: new Date().toISOString() })
        .eq("id", 1);
      return json(200, { ok: true, action: "dispatched_readiness_test", active_session_ids: activeIds });
    }

    // C) 20-MINUTE CRITICAL ALERT if still not passed
    if (msUntil <= CRITICAL_ALERT_LEAD_MIN * 60_000 && msUntil >= -5 * 60_000 && soonest.readiness_status !== "passed") {
      const alreadyAlerted =
        state.health_alert_sent_for_window &&
        new Date(state.health_alert_sent_for_window).toISOString() === new Date(soonest.starts_at).toISOString();
      if (!alreadyAlerted) {
        await db
          .from("missionctrl_webinar_server_state")
          .update({ health_alert_sent_for_window: soonest.starts_at, updated_at: new Date().toISOString() })
          .eq("id", 1);
        await sendAlertEmail(
          "[MissionCtrl ALERT] Webinar server still not ready 20 min before start",
          [
            `The Jitsi webinar server (${ROOM_URL}) has not passed its readiness check 20 minutes before the session starting at ${soonest.starts_at}.`,
            "",
            `Server status: ${state.status}`,
            `Readiness status: ${soonest.readiness_status || "not checked"}`,
            `Vultr instance: ${state.vultr_instance_id || "unknown"}`,
            `IPv4: ${state.ipv4 || "unknown"}`,
            `Last error: ${state.last_error || "none"}`,
          ].join("\n"),
        );
        return json(200, { ok: true, action: "sent_20m_alert" });
      }
    }
  }

  // D) TEAR DOWN (30 min after last active/overlapping session ends, or all cancelled)
  if (keepAliveSessions.length === 0 && (state.status === "up" || state.status === "starting" || state.status === "error")) {
    try {
      await db
        .from("missionctrl_webinar_server_state")
        .update({ status: "stopping", last_action: "dispatch_down", updated_at: new Date().toISOString() })
        .eq("id", 1);
      await dispatchWorkflow("down", state.max_participants ?? 45, state.active_session_ids ?? []);
      return json(200, { ok: true, action: "dispatched_down" });
    } catch (e) {
      await db
        .from("missionctrl_webinar_server_state")
        .update({ status: "error", last_error: String(e), updated_at: new Date().toISOString() })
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
