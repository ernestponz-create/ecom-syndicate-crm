-- Quick-note dispositions -> Meta Conversions API (via note-capi edge function).
-- 2026-11-30, Ava. Approved by Gavriel 23:07–23:12 IST.
--
-- Replaces the deal-stage CAPI trigger: Deals was removed from the CRM UI, and
-- Schedule / MeetingCompleted / Purchase now come from contact-note quick
-- dispositions (and Schedule also from calendly-webhook, same event id).
--
--   "Booked a call or meeting" -> Schedule
--   "Meeting completed"        -> MeetingCompleted
--   "Sale / Closed won"        -> Purchase
--
-- Calendly notes are not mapped here; calendly-webhook sends Schedule itself.
-- note-capi re-reads the note and only sends on a mapped disposition.

drop trigger if exists "91_deal_stage_capi" on public.deals;
drop function if exists public.esy_deal_stage_capi();

create or replace function public.esy_note_capi()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.contact_id is not null and new.text is not null then
    begin
      perform net.http_post(
        url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/note-capi',
        headers := jsonb_build_object('Content-Type', 'application/json'),
        body := jsonb_build_object('note_id', new.id),
        timeout_milliseconds := 5000
      );
    exception when others then
      raise warning 'esy_note_capi failed: %', sqlerrm;
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.esy_note_capi() from public, anon, authenticated;
drop trigger if exists "91_note_capi" on public.contact_notes;
create trigger "91_note_capi"
  after insert on public.contact_notes
  for each row execute function public.esy_note_capi();
