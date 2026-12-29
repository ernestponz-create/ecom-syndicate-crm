// Public read-only list of upcoming MissionCtrl webinar sessions.
// GET with no auth. verify_jwt must be off.
// 200 {"sessions":[{"id","starts_at","timezone","duration_minutes"}]}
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

  const { data, error } = await supabaseAdmin
    .from("missionctrl_webinar_sessions")
    .select("id, starts_at, timezone, duration_minutes, cancelled_at")
    .is("cancelled_at", null)
    .gt("starts_at", new Date().toISOString())
    .order("starts_at", { ascending: true })
    .limit(10);

  if (error) {
    console.error("missionctrl-webinars query failed", error.message);
    return json(500, { error: "Server error" });
  }

  try {
    return json(200, {
      sessions: listUpcomingSessions(data ?? []),
    });
  } catch (e) {
    console.error("missionctrl-webinars format failed", String(e));
    return json(500, { error: "Server error" });
  }
});
