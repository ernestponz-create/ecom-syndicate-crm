-- "Next steps confirmed" stops the call cadence, and "Urgent follow-up" flag (Gavriel, 2026-12-16).
-- 1. Cadence end -> Cold never switches a lead that has a "Next steps confirmed" call.
-- 2. New "Next steps confirmed" results need a next-step date and time (existing rows without one are left as they are).
-- 3. Current next step + Urgent follow-up, computed from data:
--    current next step = the lead's latest "Next steps confirmed" call.
--    Urgent follow-up = its next-step time passed by 60+ min, and no call logged in the window
--    (15 min before .. 60 min after) has result reached or next_steps_confirmed.
--    A newer "Next steps confirmed" replaces the current next step, which clears the flag.
-- No status backfill: existing leads are not changed.
-- The existing trigger 20_call_result_next_steps_hot already turns the lead Hot (except DNC).

-- 1.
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
  if exists (select 1 from public.call_results r
              where r.contact_id = p_contact_id and r.result = 'next_steps_confirmed') then
    return false;
  end if;
  select count(*) into v_n from public.call_results r where r.contact_id = p_contact_id;
  if v_n < 6 then return false; end if;
  if public.esy_contact_is_booked(p_contact_id) then return false; end if;
  update public.contacts set status = 'cold'
   where id = p_contact_id and status = 'warm' and not coalesce(phone_invalid, false);
  return found;
end $f$;

-- 2.
create or replace function public.esy_require_next_step_at()
returns trigger language plpgsql set search_path to '' as $f$
begin
  if new.result = 'next_steps_confirmed' and new.next_step_at is null then
    if tg_op = 'INSERT'
       or old.result is distinct from 'next_steps_confirmed'
       or old.next_step_at is not null then
      raise exception 'Next steps confirmed needs the next step date and time'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $f$;

drop trigger if exists "05_require_next_step_at" on public.call_results;
create trigger "05_require_next_step_at"
  before insert or update of result, next_step_at on public.call_results
  for each row execute function public.esy_require_next_step_at();

-- 3.
create or replace function public.esy_next_step_status(p_contact_id bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare
  v_id bigint; v_called timestamptz; v_next timestamptz; v_reached boolean; v_urgent boolean := false;
begin
  select r.id, r.called_at, r.next_step_at into v_id, v_called, v_next
    from public.call_results r
   where r.contact_id = p_contact_id and r.result = 'next_steps_confirmed'
   order by r.called_at desc, r.id desc
   limit 1;
  if v_id is null then
    return jsonb_build_object('has_next_steps', false, 'confirmed_at', null, 'next_step_at', null, 'urgent_follow_up', false);
  end if;
  if v_next is not null and now() >= v_next + interval '60 minutes' then
    select exists (
      select 1 from public.call_results c
       where c.contact_id = p_contact_id
         and c.id <> v_id
         and c.result in ('reached', 'next_steps_confirmed')
         and c.called_at >= v_next - interval '15 minutes'
         and c.called_at <= v_next + interval '60 minutes'
    ) into v_reached;
    v_urgent := not v_reached;
  end if;
  return jsonb_build_object('has_next_steps', true, 'confirmed_at', v_called, 'next_step_at', v_next, 'urgent_follow_up', v_urgent);
end $f$;

create or replace function public.contact_next_step_status(p_contact_id bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $f$
begin
  if public.crm_is_locked() then raise exception 'CRM_CLOSED_FOR_SHABBAT' using errcode = 'P0001'; end if;
  if public.current_sales_id() is null then raise exception 'not signed in'; end if;
  return public.esy_next_step_status(p_contact_id);
end $f$;

revoke all on function public.esy_next_step_status(bigint) from public, anon, authenticated;
revoke all on function public.contact_next_step_status(bigint) from public, anon;
grant execute on function public.contact_next_step_status(bigint) to authenticated;

-- Contacts list: filterable column. Only leads with a next step are evaluated.
create or replace view public.contacts_summary with (security_invoker = on) as
 SELECT co.id,
    co.first_name,
    co.last_name,
    co.gender,
    co.title,
    co.background,
    co.avatar,
    co.first_seen,
    co.last_seen,
    co.has_newsletter,
    co.status,
    co.tags,
    co.company_id,
    co.sales_id,
    co.linkedin_url,
    co.email_jsonb,
    co.phone_jsonb,
    jsonb_path_query_array(co.email_jsonb, '$[*]."email"'::jsonpath)::text AS email_fts,
    jsonb_path_query_array(co.phone_jsonb, '$[*]."number"'::jsonpath)::text AS phone_fts,
    c.name AS company_name,
    count(DISTINCT t.id) FILTER (WHERE t.done_date IS NULL) AS nb_tasks,
    co.lead_source,
    co.readiness,
    co.situation,
    co.timeline,
    co.goal,
    co.phone_invalid,
    co.phone_invalid_reason,
    co.phone_invalid_at,
    ( SELECT w.deadline_at
           FROM lead_call_windows w
          WHERE w.contact_id = co.id AND NOT w.sales_id IS DISTINCT FROM co.sales_id) AS call_deadline_at,
    ( SELECT w.started_at
           FROM lead_call_windows w
          WHERE w.contact_id = co.id AND NOT w.sales_id IS DISTINCT FROM co.sales_id) AS call_window_started_at,
    ( SELECT w.timezone
           FROM lead_call_windows w
          WHERE w.contact_id = co.id AND NOT w.sales_id IS DISTINCT FROM co.sales_id) AS call_window_tz,
    coalesce((public.esy_next_step_status(co.id) ->> 'urgent_follow_up')::boolean, false) AS urgent_follow_up
   FROM contacts co
     LEFT JOIN tasks t ON co.id = t.contact_id
     LEFT JOIN companies c ON co.company_id = c.id
  GROUP BY co.id, c.name;

-- The contacts list view runs as the signed-in user, so it must be allowed to call the status function.
grant execute on function public.esy_next_step_status(bigint) to authenticated;
