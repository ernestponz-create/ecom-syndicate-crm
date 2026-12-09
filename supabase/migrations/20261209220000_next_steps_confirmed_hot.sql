-- Next steps confirmed (Gavriel, Dec 9 2026): "hot mean next steps confirmed by call agent".
-- Reps get a new call result "Next steps confirmed" in the "Log call result" picker. Logging it sets the
-- lead's temperature (contacts.status) to hot automatically. Only the temperature is changed, and a
-- do-not-call lead is never turned hot.

-- 1. Allow the new result value.
alter table public.call_results drop constraint if exists call_results_result_check;
alter table public.call_results
  add constraint call_results_result_check
  check (result in ('reached', 'voicemail', 'no_answer', 'invalid', 'next_steps_confirmed'));

-- 2. Turn the lead hot when that result is logged.
create or replace function public.esy_call_result_next_steps_hot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.result = 'next_steps_confirmed' then
    update public.contacts
       set status = 'hot'
     where id = new.contact_id
       and status is distinct from 'hot'
       and status is distinct from 'dnc';
  end if;
  return null;
end;
$$;
revoke all on function public.esy_call_result_next_steps_hot() from public, anon, authenticated;
drop trigger if exists "20_call_result_next_steps_hot" on public.call_results;
create trigger "20_call_result_next_steps_hot"
  after insert or update of result on public.call_results
  for each row execute function public.esy_call_result_next_steps_hot();

-- 3. A "Next steps confirmed" result is a logged call attempt, so it clears the rep's call clock like the others.
CREATE OR REPLACE FUNCTION public.esy_clear_call_window_on_result()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.result in ('reached', 'voicemail', 'no_answer', 'invalid', 'next_steps_confirmed') then
    delete from public.lead_call_windows w
     where w.contact_id = new.contact_id
       and w.sales_id = new.sales_id
       and new.called_at >= w.started_at - interval '1 minute';
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.esy_expire_call_windows()
 RETURNS TABLE(expired_contact_id bigint, expired_sales_id bigint, expired_deadline timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  v_id bigint;
begin
  for r in
    select w.contact_id, w.sales_id, w.deadline_at, w.started_at
      from public.lead_call_windows w
      join public.contacts c on c.id = w.contact_id and c.sales_id = w.sales_id
      join public.sales s on s.id = w.sales_id
     where w.deadline_at <= now()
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

-- 4. Admin call history and funnel: show / count "Next steps confirmed" as a conversation.
CREATE OR REPLACE FUNCTION public.contact_pbx_calls(p_contact_id bigint)
 RETURNS TABLE(call_uniqueid text, started_at timestamp with time zone, direction text, who text, talk_seconds integer, result text, can_play boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_me bigint := public.current_sales_id();
  v_admin boolean := public.is_admin();
begin
  if public.crm_is_locked() then raise exception 'CRM_CLOSED_FOR_SHABBAT' using errcode = 'P0001'; end if;
  if v_me is null then raise exception 'not signed in'; end if;
  -- Dec 7 2026, Gavriel: "Hide from rep." Only admins get the lead call history; reps get nothing.
  if not v_admin then
    raise exception 'ADMINS_ONLY' using errcode = 'P0001';
  end if;
  return query
  with keys as (select k.phone_key from public.contact_phone_keys k where k.contact_id = p_contact_id),
  min_talk as (select coalesce((select st.min_talk_seconds from public.call_report_settings st where st.id = 1), 10) s),
  one as (  -- one row per call (the PBX writes several legs per call): prefer the leg that was answered
    select distinct on (p.uniqueid) p.uniqueid, p.started_at, p.extension, p.direction, p.dst, p.disposition,
           coalesce(p.billsec, 0) as billsec
      from public.pbx_calls p
     where p.direction in ('outbound', 'inbound') and p.dst_key in (select phone_key from keys)
     order by p.uniqueid, (p.disposition = 'ANSWERED') desc, p.billsec desc nulls last, p.extension nulls last
  ),
  -- the rep's logged result for a connected outbound call is the one logged closest in time (within 3 hours), the same
  -- 3-hour rule the Call history tab uses for voicemail
  logged as (
    select o.uniqueid, (
      select cr.result from public.call_results cr
       where (cr.contact_id = p_contact_id or public.esy_phone_key(cr.phone) in (select phone_key from keys))
         and abs(extract(epoch from (o.started_at - cr.called_at))) <= 10800
       order by abs(extract(epoch from (o.started_at - cr.called_at))), cr.called_at desc limit 1) as result
      from one o where o.billsec > 0 and o.direction = 'outbound'
  )
  select o.uniqueid, o.started_at, o.direction,
         case
           when o.direction = 'inbound' and o.extension is null then 'Lead called us'
           else coalesce((select btrim(coalesce(s.first_name, '') || ' ' || coalesce(nullif(s.last_name, '-'), ''))
                            from public.sales s where s.id = public.call_ext_owner(o.extension, o.started_at)),
                         'Team member')
         end,
         o.billsec::int,
         case
           when l.result = 'reached' then 'Talked'
           when l.result = 'next_steps_confirmed' then 'Next steps confirmed'
           when l.result = 'voicemail' then 'Voicemail'
           when l.result = 'no_answer' then 'No answer'
           when l.result = 'invalid' then 'Wrong number'
           when o.direction = 'inbound' and o.dst like 'vm%' then 'Voicemail'
           when o.disposition = 'ANSWERED' and o.billsec >= (select s from min_talk) then 'Talked'
           when o.disposition = 'ANSWERED' and o.billsec > 0 then 'Hung up quickly'
           when o.disposition = 'BUSY' then 'Busy'
           else 'No answer'
         end,
         (v_admin and o.billsec > 0 and not (o.direction = 'inbound' and o.dst like 'vm%')
            and o.started_at > now() - interval '90 days')
    from one o left join logged l on l.uniqueid = o.uniqueid
   order by o.started_at desc;
end $function$;

CREATE OR REPLACE FUNCTION public.call_funnel(p_from timestamp with time zone, p_to timestamp with time zone, p_sales_id bigint DEFAULT NULL::bigint)
 RETURNS TABLE(step text, label text, leads integer, sort integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
BEGIN
  IF public.crm_is_locked() THEN RAISE EXCEPTION 'CRM_CLOSED_FOR_SHABBAT' USING ERRCODE = 'P0001'; END IF;
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  with calls as (select * from public.call_attempts c where c.direction = 'outbound' and c.contact_id is not null
                   and c.started_at >= p_from and c.started_at < p_to and (p_sales_id is null or c.sales_id = p_sales_id)),
  res as (select * from public.call_results r where r.called_at >= p_from and r.called_at < p_to
            and (p_sales_id is null or r.sales_id = p_sales_id)),
  contacted as (select contact_id from calls union select contact_id from res),
  reached as (select contact_id from calls where result = 'answered' union select contact_id from res where result in ('reached', 'next_steps_confirmed')),
  oc as (select * from public.call_outcomes o where o.created_at >= p_from and o.created_at < p_to
           and (p_sales_id is null or o.sales_id = p_sales_id))
  select 'new', 'New leads', (select count(*)::int from public.contacts c
            where coalesce(c.submitted_at, c.first_seen) >= p_from and coalesce(c.submitted_at, c.first_seen) < p_to
              and (p_sales_id is null or c.sales_id = p_sales_id)), 1
  union all select 'contacted', 'Contacted (called)', (select count(*)::int from contacted), 2
  union all select 'no_answer', 'Called, never answered', (select count(*)::int from contacted where contact_id not in (select contact_id from reached)), 3
  union all select 'booked', 'Call booked', (select count(distinct x)::int from (
            select contact_id x from oc where outcome = 'booked'
            union select m.contact_id from public.meetings m
             where p_sales_id is null and m.contact_id is not null and m.created_at >= p_from and m.created_at < p_to) z), 4
  union all select 'proposal', 'Proposal sent', (select count(distinct cs.contact_id)::int from public.contract_submissions cs
            where cs.status <> 'failed' and cs.created_at >= p_from and cs.created_at < p_to
              and (p_sales_id is null or cs.sent_by_sales_id = p_sales_id)), 5
  union all select 'won', 'Won', (select count(*)::int from public.deals d where d.stage in ('won','live')
            and d.updated_at >= p_from and d.updated_at < p_to and (p_sales_id is null or d.sales_id = p_sales_id)), 6
  union all select 'lost', 'Lost', (select count(distinct x)::int from (
            select contact_id x from oc where outcome = 'not_interested'
            union select unnest(d.contact_ids) from public.deals d where d.stage = 'lost'
             and d.updated_at >= p_from and d.updated_at < p_to and (p_sales_id is null or d.sales_id = p_sales_id)) z), 7
  order by 4;
end $function$;
