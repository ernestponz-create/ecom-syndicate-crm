// Contact-note dispositions -> Meta Conversions API.
//
// Called by the DB trigger "91_note_capi" (pg_net) with { note_id } when a
// contact note is inserted. Re-reads the note from the DB and only sends when
// the first line matches a mapped quick-note disposition, so a forged call
// cannot invent conversions. No JWT needed (verify_jwt = false).
//
//   "Booked a call or meeting" -> Schedule          event_id schedule_<contact_id>
//   "Meeting completed"        -> MeetingCompleted  event_id meeting_completed_<contact_id>
//   "Sale / Closed won"        -> Purchase          event_id purchase_<contact_id>
//
// Calendly notes ("Calendly call booked") are ignored here. Schedule for
// Calendly bookings is sent by calendly-webhook with the same schedule_<id>
// event id so Meta dedupes a single booking per lead.
// Test contacts (@example.com) only send when the request has a test_event_code.
import { supabaseAdmin as db } from "../_shared/supabaseAdmin.ts";
import {
  dispositionToCapi,
  emailFromJsonb,
  phoneFromJsonb,
  sendCrmConversion,
} from "../_shared/metaCapi.ts";

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { ok: false });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, message: "Invalid JSON" });
  }
  const noteId = Number(body.note_id);
  if (!Number.isSafeInteger(noteId) || noteId <= 0)
    return json(400, { ok: false, message: "note_id required" });
  const testCodeIn =
    typeof body.test_event_code === "string" &&
    /^TEST[A-Za-z0-9]{1,30}$/.test(body.test_event_code)
      ? body.test_event_code
      : null;

  const { data: note, error } = await db
    .from("contact_notes")
    .select("id, contact_id, text")
    .eq("id", noteId)
    .single();
  if (error || !note)
    return json(404, { ok: false, message: "note not found" });
  const mapped = dispositionToCapi(String(note.text ?? ""));
  if (!mapped)
    return json(200, { ok: true, skipped: "disposition not mapped" });

  const { data: c, error: cErr } = await db
    .from("contacts")
    .select(
      "id, first_name, last_name, email_jsonb, phone_jsonb, meta_lead_id, fbc, fbp",
    )
    .eq("id", note.contact_id)
    .single();
  if (cErr || !c) return json(404, { ok: false, message: "contact not found" });

  const eventId = `${mapped.eventIdPrefix}_${c.id}`;
  const result = await sendCrmConversion({
    eventName: mapped.eventName,
    eventId,
    contact: {
      id: c.id,
      first_name: c.first_name,
      last_name: c.last_name,
      email: emailFromJsonb(c.email_jsonb),
      phone: phoneFromJsonb(c.phone_jsonb),
      meta_lead_id: c.meta_lead_id,
      fbc: c.fbc,
      fbp: c.fbp,
    },
    extraCustom: { disposition: mapped.eventName, note_id: note.id },
    testEventCode: testCodeIn,
  });
  return json(200, {
    ok: true,
    note_id: note.id,
    contact_id: c.id,
    event: mapped.eventName,
    event_id: eventId,
    ...result,
  });
});
