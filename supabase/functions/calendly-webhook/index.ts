// Calendly webhook receiver: DISABLED on 2026-12-09 (Ernest's decision: Calendly booking is stopped).
// It no longer reads the payload, writes meetings, adds notes or tags, or sends Meta events.
// 410 Gone tells Calendly to stop delivering. Existing meetings and contacts stay as they were.
// The previous version is in git history (commit before 'Disable the Calendly webhook receiver').
Deno.serve(() =>
  new Response(JSON.stringify({ ok: false, disabled: true, error: "calendly_webhook_disabled" }), {
    status: 410,
    headers: { "content-type": "application/json" },
  }),
);
