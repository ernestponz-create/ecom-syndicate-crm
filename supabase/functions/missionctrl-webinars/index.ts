// Public read-only list of upcoming open MissionCtrl webinar sessions.
// GET with no auth. verify_jwt must be off.
// Skips cancelled and full sessions so /webinar always shows the next open session.
import { supabaseAdmin } from "../_shared/supabaseAdmin.ts";
import { listUpcomingSessions } from "./listUpcoming.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== "GET") {
    return json(405, { error: "Method not allowed" });
  }

  const { data: sessions, error } = await supabaseAdmin
    .from("missionctrl_webinar_sessions")
    .select("id, starts_at, timezone, duration_minutes, max_attendees, registration_cap_multiplier, cancelled_at")
    .is("cancelled_at", null)
    .gt("starts_at", new Date().toISOString())
    .order("starts_at", { ascending: true })
    .limit(25);

  if (error) {
    console.error("missionctrl-webinars query failed", error.message);
    return json(500, { error: "Server error" });
  }

  const sessionIds = (sessions ?? []).map((s: any) => s.id);
  const regCounts: Record<string, number> = {};
  if (sessionIds.length > 0) {
    const { data: regs, error: regErr } = await supabaseAdmin
      .from("missionctrl_webinar_registrations")
      .select("session_id")
      .in("session_id", sessionIds)
      .eq("is_test", false);
    if (regErr) {
      console.error("missionctrl-webinars reg count failed", regErr.message);
    } else {
      for (const r of regs ?? []) {
        const sid = String((r as any).session_id);
        regCounts[sid] = (regCounts[sid] ?? 0) + 1;
      }
    }
  }

  try {
    return json(200, {
      sessions: listUpcomingSessions(sessions ?? [], Date.now(), regCounts),
    });
  } catch (e) {
    console.error("missionctrl-webinars format failed", String(e));
    return json(500, { error: "Server error" });
  }
});
