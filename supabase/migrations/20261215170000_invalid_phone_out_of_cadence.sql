-- Invalid numbers are out of the call cadence altogether (Gavriel approved 2026-12-15: "invalid number should be out of call cadence altogether").
-- * No 60-minute "Call within" window starts for a lead whose number is flagged invalid.
-- * Flagging a number invalid drops any open window; the expiry cron never returns an invalid lead to Unassigned or blocks the rep.
-- * Clearing the flag (admin, or editing the number so it passes the check) puts the lead back in the cadence:
--   if the owner is a non-admin rep who has not logged a qualifying call on it yet, a fresh window starts.

create or replace function public.esy_sync_call_window()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_admin boolean;
  v_tz text;
  v_owner_changed boolean;
  v_revalidated boolean;
begin
  v_owner_changed := tg_op = 'INSERT' or old.sales_id is distinct from new.sales_id;
  v_revalidated := tg_op = 'UPDATE'
    and coalesce(old.phone_invalid, false) and not coalesce(new.phone_invalid, false);
  -- Drop any previous window when the owner changes or the lead is unassigned.
  if tg_op = 'UPDATE' and old.sales_id is distinct from new.sales_id then
    delete from public.lead_call_windows where contact_id = new.id;
  end if;
  -- Invalid number: out of the call cadence, so no window at all.
  if coalesce(new.phone_invalid, false) then
    delete from public.lead_call_windows where contact_id = new.id;
    return null;
  end if;
  if new.sales_id is null then
    return null;
  end if;
  if not v_owner_changed and not v_revalidated then
    return null;
  end if;
  select s.administrator into v_admin from public.sales s where s.id = new.sales_id;
  if coalesce(v_admin, false) then
    return null;
  end if;
  if public.esy_contact_is_calendly(new.id) then
    return null;
  end if;
  -- Back in the cadence after the flag was cleared: only start the clock if this rep has not called the lead yet.
  if not v_owner_changed and exists (
       select 1 from public.call_results cr
        where cr.contact_id = new.id
          and cr.sales_id = new.sales_id
          and cr.result in ('reached', 'voicemail', 'no_answer', 'invalid', 'next_steps_confirmed')) then
    return null;
  end if;
  v_tz := coalesce(public.esy_contact_timezone(new.id), 'America/New_York');
  insert into public.lead_call_windows (contact_id, sales_id, started_at, deadline_at, timezone)
    values (new.id, new.sales_id, now(), public.esy_call_window_deadline(now(), v_tz, 60), v_tz)
  on conflict (contact_id) do update
    set sales_id = excluded.sales_id,
        started_at = excluded.started_at,
        deadline_at = excluded.deadline_at,
        timezone = excluded.timezone;
  return null;
end;
$function$;

drop trigger if exists "94_sync_call_window" on public.contacts;
create trigger "94_sync_call_window"
  after insert or update of sales_id, phone_invalid, phone_jsonb on public.contacts
  for each row execute function public.esy_sync_call_window();

create or replace function public.esy_expire_call_windows()
 returns table(expired_contact_id bigint, expired_sales_id bigint, expired_deadline timestamp with time zone)
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r record;
  v_id bigint;
begin
  -- Invalid numbers are out of the cadence: drop any window left on them, never expire them.
  delete from public.lead_call_windows w
   using public.contacts c
   where c.id = w.contact_id and coalesce(c.phone_invalid, false);
  for r in
    select w.contact_id, w.sales_id, w.deadline_at, w.started_at
      from public.lead_call_windows w
      join public.contacts c on c.id = w.contact_id and c.sales_id = w.sales_id
      join public.sales s on s.id = w.sales_id
     where w.deadline_at <= now()
       and not coalesce(c.phone_invalid, false)
       and not s.administrator
       and not public.esy_contact_is_calendly(w.contact_id)
       and not exists (
         select 1 from public.call_results cr
          where cr.contact_id = w.contact_id
            and cr.sales_id = w.sales_id
            and cr.result in ('reached', 'voicemail', 'no_answer', 'invalid', 'next_steps_confirmed')
            and cr.called_at >= w.started_at - interval '1 minute')
  loop
    update public.contacts c
       set sales_id = null
     where c.id = r.contact_id and c.sales_id = r.sales_id
       and not coalesce(c.phone_invalid, false)
    returning c.id into v_id;
    if v_id is not null then
      insert into public.lead_claims (contact_id, sales_id, actor_sales_id, outcome, lead_age_seconds)
        values (r.contact_id, r.sales_id, null, 'expired',
                greatest(0, extract(epoch from now() - r.started_at)::int));
      insert into public.lead_claim_blocks (contact_id, sales_id, expired_at)
        values (r.contact_id, r.sales_id, now())
      on conflict (contact_id, sales_id) do update set expired_at = excluded.expired_at;
      delete from public.lead_call_windows where contact_id = r.contact_id;
      expired_contact_id := r.contact_id;
      expired_sales_id := r.sales_id;
      expired_deadline := r.deadline_at;
      return next;
    end if;
  end loop;
end;
$function$;

-- One-time cleanup: remove open windows on leads already flagged invalid (nobody is unassigned).
delete from public.lead_call_windows w
 using public.contacts c
 where c.id = w.contact_id and coalesce(c.phone_invalid, false);
