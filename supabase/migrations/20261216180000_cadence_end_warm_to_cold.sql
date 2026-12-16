-- Warm -> Cold when the call cadence ends (Gavriel, Dec 16 2026: "once call cadence end it should switch to cold automatically").
-- Same definition as the lead-page call timeline (buildTimeline: emailNext = all six attempts logged and not booked,
-- "Move to email follow-up"): the lead has 6 or more logged call_results rows and is not booked.
-- Booked = same check as bookedLead.ts: "Booked meeting" / "Meeting completed" journey tag, a meeting that is not
-- canceled/rescheduled, or a "Booked" call outcome.
-- Only a Warm lead is switched. Hot, DNC, Cold, booked and invalid-number leads are left unchanged.
-- Runs in the database on every new logged call, so it does not depend on anyone opening the page.
-- Turning the lead Cold fires the existing "96_cold_lead_sequence" trigger, which enrolls it in the cold-lead
-- email sequence (the "move to email follow-up").
-- No backfill here: see the report (backfill held because it would enroll existing leads in the email sequence).

create or replace function public.esy_contact_is_booked(p_contact_id bigint)
returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (
           select 1 from public.contacts c
             join public.tags t on t.id = any (c.tags)
            where c.id = p_contact_id and t.name in ('Booked meeting', 'Meeting completed'))
      or exists (
           select 1 from public.meetings m
            where m.contact_id = p_contact_id and m.status not in ('canceled', 'rescheduled'))
      or exists (
           select 1 from public.call_outcomes o
            where o.contact_id = p_contact_id and o.outcome = 'booked')
$f$;

-- Returns true when the lead was switched Warm -> Cold.
create or replace function public.esy_cadence_end_to_cold(p_contact_id bigint)
returns boolean language plpgsql security definer set search_path to '' as $f$
declare v_n int;
begin
  if p_contact_id is null then return false; end if;
  if not exists (select 1 from public.contacts c
                  where c.id = p_contact_id and c.status = 'warm'
                    and not coalesce(c.phone_invalid, false)) then
    return false;
  end if;
  select count(*) into v_n from public.call_results r where r.contact_id = p_contact_id;
  if v_n < 6 then return false; end if;
  if public.esy_contact_is_booked(p_contact_id) then return false; end if;
  update public.contacts set status = 'cold'
   where id = p_contact_id and status = 'warm' and not coalesce(phone_invalid, false);
  return found;
end $f$;

create or replace function public.esy_call_result_cadence_cold()
returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  begin
    perform public.esy_cadence_end_to_cold(new.contact_id);
  exception when others then
    raise warning 'esy_call_result_cadence_cold failed for contact %: %', new.contact_id, sqlerrm;
  end;
  return null;
end $f$;

revoke all on function public.esy_contact_is_booked(bigint), public.esy_cadence_end_to_cold(bigint),
  public.esy_call_result_cadence_cold() from public, anon, authenticated;

drop trigger if exists "40_call_result_cadence_cold" on public.call_results;
create trigger "40_call_result_cadence_cold"
  after insert on public.call_results
  for each row execute function public.esy_call_result_cadence_cold();
