-- CRM call reports (Call history tab, Team report, required call outcome), 3 Dec 2026.
-- Approved by Gavriel 3 Dec (build yes, recordings kept 90 days on the PBX). Built SWITCHED OFF.
--
-- Nothing here touches public.contacts' columns, grants or policies (the 2 Dec 10:46 outage).
-- Call data stays in the existing admin-only public.pbx_calls (filled every 5 min by James's PBX cron
-- through the cdr-ingest Edge Function). This migration only adds:
--   call_report_settings    one row: the feature flag (enabled=false) and the time outcomes become required
--   extension_assignments   extension -> person with date ranges (admins only)
--   call_outcomes           Booked / Not interested / Call back / Wrong number (a lead update; reps see their own)
--   call_attempts           view, one row per PBX call, admins only (is_admin() filter)
--   functions               record_call_outcome, my_pending_call_outcomes, contact_call_timeline,
--                           call_team_report, call_funnel, call_ext_owner
-- Lead status changes from an outcome happen only inside record_call_outcome (SECURITY DEFINER):
--   Booked -> the lead's open deal moves to "Call booked"; Not interested -> deal to "Lost";
--   Wrong number -> the existing phone_invalid flag (same columns the 2 Dec Invalid result uses).
-- Recordings are never stored here: the call-recording Edge Function streams them from the PBX by call id.

-- ---------- settings / feature flag ----------
create table if not exists public.call_report_settings (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default false,             -- master switch: OFF until Gavriel's go-live yes
  outcomes_required_since timestamptz,                -- answered calls after this need an outcome (set at go-live)
  min_talk_seconds integer not null default 10,       -- a call counts as answered (connected) from this much talk time;
                                                      -- shorter PBX "ANSWERED" calls are mostly voicemail greetings / hang-ups
  updated_at timestamptz not null default now()
);
insert into public.call_report_settings (id) values (1) on conflict (id) do nothing;
alter table public.call_report_settings enable row level security;
drop policy if exists "call_report_settings read" on public.call_report_settings;
create policy "call_report_settings read" on public.call_report_settings for select to authenticated using (true);
revoke all on public.call_report_settings from anon, authenticated;
grant select on public.call_report_settings to authenticated;
grant all on public.call_report_settings to service_role;

create or replace function public.esy_call_reports_on()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.call_report_settings where id = 1), false)
$$;

-- ---------- extension -> person, with date ranges ----------
create table if not exists public.extension_assignments (
  id bigint generated always as identity primary key,
  extension text not null check (extension ~ '^[0-9]{2,6}$'),
  sales_id bigint not null references public.sales(id) on delete cascade,
  label text,                                          -- e.g. "Sales 1"
  valid_from timestamptz not null default now(),
  valid_to timestamptz,                                -- null = still assigned
  note text,
  created_at timestamptz not null default now(),
  check (valid_to is null or valid_to > valid_from)
);
create index if not exists extension_assignments_ext_idx on public.extension_assignments (extension, valid_from);

-- One person per extension at any moment (checked by trigger; btree_gist is not needed).
create or replace function public.esy_extension_assignment_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.extension_assignments a
     where a.extension = new.extension and a.id <> new.id
       and tstzrange(a.valid_from, a.valid_to) && tstzrange(new.valid_from, new.valid_to)
  ) then
    raise exception 'Extension % is already assigned in that period. End the current assignment first.', new.extension;
  end if;
  return new;
end $$;
drop trigger if exists "10_extension_assignment_check" on public.extension_assignments;
create trigger "10_extension_assignment_check" before insert or update on public.extension_assignments
  for each row execute function public.esy_extension_assignment_check();

-- Seed the current map (same as sales_extensions since the PBX went live on 29 Nov).
insert into public.extension_assignments (extension, sales_id, label, valid_from, note)
select v.ext, v.sid, v.label, '2026-11-29T00:00:00Z', 'Initial map (PBX go-live)'
  from (values ('100', 3::bigint, 'Gavriel'), ('101', 8::bigint, 'Sales 1'), ('102', 7::bigint, 'Sales 2'),
               ('103', 6::bigint, 'Sales 3'), ('104', 5::bigint, 'Sales 4'), ('105', 9::bigint, 'Sales 5')) v(ext, sid, label)
 where not exists (select 1 from public.extension_assignments a where a.extension = v.ext);

-- Keep the 2 Dec Call check map (sales_extensions: one current extension per person) in step
-- with edits made on the new admin page.
create or replace function public.esy_extension_assignment_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.sales_extensions where extension = old.extension and sales_id = old.sales_id;
    return null;
  end if;
  if new.valid_from <= now() and (new.valid_to is null or new.valid_to > now()) then
    delete from public.sales_extensions where extension = new.extension or sales_id = new.sales_id;
    insert into public.sales_extensions (sales_id, extension) values (new.sales_id, new.extension);
  elsif new.valid_to is not null and new.valid_to <= now() then
    delete from public.sales_extensions where extension = new.extension and sales_id = new.sales_id;
  end if;
  return null;
end $$;
drop trigger if exists "20_extension_assignment_sync" on public.extension_assignments;
create trigger "20_extension_assignment_sync" after insert or update or delete on public.extension_assignments
  for each row execute function public.esy_extension_assignment_sync();

alter table public.extension_assignments enable row level security;
drop policy if exists "extension_assignments admin" on public.extension_assignments;
create policy "extension_assignments admin" on public.extension_assignments for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.extension_assignments from anon, authenticated;
grant select, insert, update, delete on public.extension_assignments to authenticated;
grant all on public.extension_assignments to service_role;

create or replace function public.call_ext_owner(p_extension text, p_at timestamptz)
returns bigint language sql stable security definer set search_path = '' as $$
  select a.sales_id from public.extension_assignments a
   where a.extension = p_extension and a.valid_from <= p_at and (a.valid_to is null or a.valid_to > p_at)
   order by a.valid_from desc limit 1
$$;
revoke all on function public.call_ext_owner(text, timestamptz) from public, anon, authenticated;

-- ---------- outcomes ----------
create table if not exists public.call_outcomes (
  id bigint generated always as identity primary key,
  contact_id bigint not null references public.contacts(id) on delete cascade,
  sales_id bigint references public.sales(id) on delete set null,
  call_uniqueid text,                                  -- PBX call id when the outcome is for a specific call
  outcome text not null check (outcome in ('booked','not_interested','call_back','wrong_number')),
  meeting_at timestamptz,
  callback_at timestamptz,
  task_id bigint,
  deal_ids bigint[],
  note text,
  source text not null default 'rep' check (source in ('rep','admin','self_booked')),
  created_at timestamptz not null default now(),
  check (outcome <> 'booked' or meeting_at is not null)
);
create unique index if not exists call_outcomes_one_per_call on public.call_outcomes (call_uniqueid) where call_uniqueid is not null;
create index if not exists call_outcomes_contact_idx on public.call_outcomes (contact_id, created_at desc);
create index if not exists call_outcomes_sales_idx on public.call_outcomes (sales_id, created_at);
alter table public.call_outcomes enable row level security;
drop policy if exists "call_outcomes read" on public.call_outcomes;
create policy "call_outcomes read" on public.call_outcomes for select to authenticated
  using (public.is_admin() or sales_id = (select public.current_sales_id()));
revoke all on public.call_outcomes from anon, authenticated;
grant select on public.call_outcomes to authenticated;     -- writes only through record_call_outcome()
grant all on public.call_outcomes to service_role;

-- ---------- one row per PBX call (admins only) ----------
create or replace view public.call_attempts as
with one as (
  select distinct on (p.uniqueid) p.uniqueid, p.started_at, p.extension, p.direction, p.src, p.dst, p.dst_key,
         p.disposition, p.duration, p.billsec
    from public.pbx_calls p
   where p.direction in ('outbound','inbound')
   order by p.uniqueid, (p.disposition = 'ANSWERED') desc, p.billsec desc nulls last, p.extension nulls last
)
select o.uniqueid, o.started_at, o.extension, o.direction, o.dst, o.dst_key, o.disposition,
       greatest(coalesce(o.duration,0) - coalesce(o.billsec,0), 0) as ring_seconds,
       coalesce(o.billsec, 0) as talk_seconds,
       public.call_ext_owner(o.extension, o.started_at) as sales_id,
       (select min(k.contact_id) from public.contact_phone_keys k where k.phone_key = o.dst_key) as contact_id,
       case
         when o.disposition = 'ANSWERED' and coalesce(o.billsec,0) > 0 and exists (
           select 1 from public.call_results cr
            where cr.result = 'voicemail' and public.esy_phone_key(cr.phone) = o.dst_key
              and cr.called_at between o.started_at - interval '3 hours' and o.started_at + interval '3 hours')
           then 'voicemail'
         when o.disposition = 'ANSWERED'
              and coalesce(o.billsec,0) >= (select st.min_talk_seconds from public.call_report_settings st where st.id = 1)
           then 'answered'
         when o.disposition = 'ANSWERED' and coalesce(o.billsec,0) > 0 then 'short'
         when o.disposition = 'ANSWERED' then 'no_answer'
         when o.disposition = 'NO ANSWER' then 'no_answer'
         when o.disposition = 'BUSY' then 'busy'
         else 'failed'
       end as result
  from one o
 where public.is_admin();
revoke all on public.call_attempts from anon, authenticated;
grant select on public.call_attempts to service_role;   -- the app reads it through the admin-checked functions below

-- ---------- record an outcome (reps and admins) ----------
create or replace function public.record_call_outcome(
  p_contact_id bigint,
  p_outcome text,
  p_call_uniqueid text default null,
  p_meeting_at timestamptz default null,
  p_callback_at timestamptz default null,
  p_note text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_me bigint := public.current_sales_id();
  v_admin boolean := public.is_admin();
  v_id bigint;
  v_task bigint;
  v_deals bigint[];
  v_name text;
  v_call record;
begin
  if v_me is null then raise exception 'not signed in'; end if;
  if not public.esy_call_reports_on() and not v_admin then
    raise exception 'Call outcomes are not switched on yet';
  end if;
  if p_outcome not in ('booked','not_interested','call_back','wrong_number') then
    raise exception 'unknown outcome %', p_outcome;
  end if;
  if p_outcome = 'booked' and p_meeting_at is null then
    raise exception 'Booked needs the meeting date and time';
  end if;
  if not exists (select 1 from public.contacts where id = p_contact_id) then
    raise exception 'lead not found';
  end if;
  if p_call_uniqueid is not null then
    select p.uniqueid, p.started_at, p.extension into v_call
      from public.pbx_calls p
      join public.contact_phone_keys k on k.contact_id = p_contact_id and k.phone_key = p.dst_key
     where p.uniqueid = p_call_uniqueid
     order by (p.disposition = 'ANSWERED') desc limit 1;
    if v_call.uniqueid is null then raise exception 'that call is not to this lead'; end if;
    if not v_admin and public.call_ext_owner(v_call.extension, v_call.started_at) is distinct from v_me then
      raise exception 'that call was made from another extension';
    end if;
  end if;

  select btrim(coalesce(first_name,'') || ' ' || coalesce(nullif(last_name,'-'),'')) into v_name
    from public.contacts where id = p_contact_id;

  if p_outcome = 'call_back' and p_callback_at is not null then
    insert into public.tasks (contact_id, type, text, due_date, sales_id)
    values (p_contact_id, 'call', 'Call back ' || coalesce(v_name, 'lead')
            || coalesce(' (' || nullif(btrim(p_note), '') || ')', ''), p_callback_at, v_me)
    returning id into v_task;
  end if;

  if p_outcome = 'booked' then
    with u as (
      update public.deals d set stage = 'call-booked', updated_at = now()
       where p_contact_id = any(d.contact_ids) and d.archived_at is null and d.stage = 'new-lead'
      returning d.id)
    select array_agg(id) into v_deals from u;
  elsif p_outcome = 'not_interested' then
    with u as (
      update public.deals d set stage = 'lost', updated_at = now()
       where p_contact_id = any(d.contact_ids) and d.archived_at is null
         and d.stage not in ('won','live','lost')
      returning d.id)
    select array_agg(id) into v_deals from u;
  elsif p_outcome = 'wrong_number' then
    update public.contacts
       set phone_invalid = true,
           phone_invalid_reason = 'Wrong number (call outcome by '
             || coalesce((select btrim(first_name || ' ' || coalesce(last_name, '')) from public.sales where id = v_me), 'a rep') || ')',
           phone_invalid_at = now()
     where id = p_contact_id and phone_invalid is distinct from true;
  end if;

  insert into public.call_outcomes (contact_id, sales_id, call_uniqueid, outcome, meeting_at, callback_at,
                                    task_id, deal_ids, note, source)
  values (p_contact_id, v_me, p_call_uniqueid, p_outcome, p_meeting_at, p_callback_at,
          v_task, v_deals, nullif(btrim(coalesce(p_note,'')), ''), case when v_admin then 'admin' else 'rep' end)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.record_call_outcome(bigint, text, text, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.record_call_outcome(bigint, text, text, timestamptz, timestamptz, text) to authenticated;

-- ---------- "pick an outcome" prompts for the signed-in person (no call log is exposed) ----------
create or replace function public.my_pending_call_outcomes()
returns table (call_uniqueid text, contact_id bigint, contact_name text, called_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with st as (select enabled, outcomes_required_since, min_talk_seconds from public.call_report_settings where id = 1),
  me as (select public.current_sales_id() as id),
  calls as (
    select distinct on (p.uniqueid) p.uniqueid, p.started_at, p.extension, p.dst_key, p.billsec
      from public.pbx_calls p, st
     where st.enabled and st.outcomes_required_since is not null
       and p.direction = 'outbound' and p.disposition = 'ANSWERED'
       and coalesce(p.billsec,0) >= st.min_talk_seconds
       and p.started_at >= st.outcomes_required_since
       and p.started_at > now() - interval '14 days'
     order by p.uniqueid, p.billsec desc nulls last
  )
  select c.uniqueid, k.contact_id,
         btrim(coalesce(ct.first_name,'') || ' ' || coalesce(nullif(ct.last_name,'-'),'')),
         c.started_at
    from calls c
    join me on public.call_ext_owner(c.extension, c.started_at) = me.id
    join lateral (select min(k.contact_id) contact_id from public.contact_phone_keys k where k.phone_key = c.dst_key) k on k.contact_id is not null
    join public.contacts ct on ct.id = k.contact_id
   where not exists (select 1 from public.call_outcomes o where o.call_uniqueid = c.uniqueid)
     and not exists (select 1 from public.call_outcomes o
                      where o.contact_id = k.contact_id and o.sales_id = me.id
                        and o.created_at >= c.started_at - interval '10 minutes')
     and not exists (select 1 from public.call_results cr
                      where cr.contact_id = k.contact_id and cr.sales_id = me.id
                        and cr.result in ('voicemail','no_answer','invalid')
                        and cr.called_at between c.started_at - interval '3 hours' and c.started_at + interval '3 hours')
   order by c.started_at
$$;
revoke all on function public.my_pending_call_outcomes() from public, anon;
grant execute on function public.my_pending_call_outcomes() to authenticated;

-- ---------- lead page "Call history" timeline (admins only) ----------
create or replace function public.contact_call_timeline(p_contact_id bigint)
returns table (at timestamptz, kind text, sales_id bigint, who text, title text, detail text,
               call_uniqueid text, talk_seconds integer, ring_seconds integer, playable boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  with keys as (select phone_key from public.contact_phone_keys where contact_id = p_contact_id),
  sname as (select id, btrim(coalesce(first_name,'') || ' ' || coalesce(last_name,'')) n from public.sales)
  select a.started_at, 'call'::text, a.sales_id,
         coalesce((select n from sname where id = a.sales_id), 'ext ' || coalesce(a.extension,'?')),
         (case a.direction when 'inbound' then 'Inbound call: ' else 'Call: ' end) || replace(a.result,'_',' '),
         'ext ' || coalesce(a.extension,'?') || ' · ' || coalesce(a.disposition,'?'),
         a.uniqueid, a.talk_seconds, a.ring_seconds, (a.talk_seconds > 0)
    from public.call_attempts a where a.dst_key in (select phone_key from keys)
  union all
  select cr.called_at, 'call_result', cr.sales_id, (select n from sname where id = cr.sales_id),
         'Rep logged: ' || replace(cr.result,'_',' '), cr.note, null, null, null, false
    from public.call_results cr where cr.contact_id = p_contact_id
  union all
  select o.created_at, 'outcome', o.sales_id, (select n from sname where id = o.sales_id),
         'Outcome: ' || case o.outcome when 'booked' then 'Booked' when 'not_interested' then 'Not interested'
                                       when 'call_back' then 'Call back' else 'Wrong number' end,
         concat_ws(' · ',
           case when o.meeting_at is not null then 'meeting ' || to_char(o.meeting_at at time zone 'America/New_York', 'Mon DD HH12:MI AM') || ' ET' end,
           case when o.callback_at is not null then 'call back ' || to_char(o.callback_at at time zone 'America/New_York', 'Mon DD HH12:MI AM') || ' ET' end,
           case o.outcome when 'booked' then 'deal → Call booked' when 'not_interested' then 'deal → Lost'
                          when 'wrong_number' then 'number flagged' end,
           o.note),
         o.call_uniqueid, null, null, false
    from public.call_outcomes o where o.contact_id = p_contact_id
  union all
  select n.date, 'note', n.sales_id, (select sn.n from sname sn where sn.id = n.sales_id),
         'Note' || coalesce(' (' || n.status || ')', ''), left(n.text, 400), null, null, null, false
    from public.contact_notes n where n.contact_id = p_contact_id
  union all
  select e.at, 'status', e.actor_sales_id, (select n from sname where id = e.actor_sales_id),
         'Contract: ' || replace(e.event,'_',' '), e.detail, null, null, null, false
    from public.contract_events e where e.contact_id = p_contact_id
  union all
  select lc.at, 'status', lc.actor_sales_id, (select n from sname where id = lc.actor_sales_id),
         'Lead ' || replace(lc.outcome,'_',' '), (select 'to ' || n from sname where id = lc.sales_id), null, null, null, false
    from public.lead_claims lc where lc.contact_id = p_contact_id
  union all
  select m.created_at, 'status', null, m.invitee_name, 'Meeting booked (self-booked)',
         to_char(m.start_time at time zone 'America/New_York', 'Mon DD HH12:MI AM') || ' ET · ' || coalesce(m.status,''),
         null, null, null, false
    from public.meetings m where m.contact_id = p_contact_id
  order by 1 desc;
end $$;
revoke all on function public.contact_call_timeline(bigint) from public, anon;
grant execute on function public.contact_call_timeline(bigint) to authenticated;

-- ---------- Team report (admins only) ----------
create or replace function public.call_team_report(p_from timestamptz, p_to timestamptz, p_sales_id bigint default null)
returns table (sales_id bigint, name text, active_days integer, calls integer, calls_per_day numeric,
               answered integer, connect_rate numeric, talk_seconds bigint, avg_talk_seconds integer,
               leads_worked integer, booked integer, missing_outcomes integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  with st as (select outcomes_required_since, min_talk_seconds from public.call_report_settings where id = 1),
  a as (select * from public.call_attempts c
         where c.direction = 'outbound' and c.started_at >= p_from and c.started_at < p_to and c.sales_id is not null
           and (p_sales_id is null or c.sales_id = p_sales_id)),
  agg as (
    select a.sales_id,
           count(distinct (a.started_at at time zone 'America/New_York')::date)::int d,
           count(*)::int n,
           count(*) filter (where a.result = 'answered')::int ans,
           sum(a.talk_seconds)::bigint talk,
           count(distinct a.contact_id)::int leads
      from a group by a.sales_id),
  bk as (select o.sales_id, count(*)::int b from public.call_outcomes o
          where o.outcome = 'booked' and o.created_at >= p_from and o.created_at < p_to group by o.sales_id),
  miss as (
    select a.sales_id, count(*)::int m from a, st
     where a.result = 'answered'
       and st.outcomes_required_since is not null and a.started_at >= st.outcomes_required_since
       and a.contact_id is not null
       and not exists (select 1 from public.call_outcomes o where o.call_uniqueid = a.uniqueid)
       and not exists (select 1 from public.call_outcomes o where o.contact_id = a.contact_id and o.sales_id = a.sales_id
                         and o.created_at >= a.started_at - interval '10 minutes')
     group by a.sales_id),
  people as (select s.id from public.sales s
              where (p_sales_id is null or s.id = p_sales_id)
                and (s.id in (select agg.sales_id from agg) or s.id in (select bk.sales_id from bk)
                     or exists (select 1 from public.extension_assignments ea where ea.sales_id = s.id and ea.valid_to is null)))
  select s.id, btrim(coalesce(s.first_name,'') || ' ' || coalesce(s.last_name,'')),
         coalesce(agg.d,0), coalesce(agg.n,0),
         case when coalesce(agg.d,0) > 0 then round(agg.n::numeric / agg.d, 1) else 0 end,
         coalesce(agg.ans,0),
         case when coalesce(agg.n,0) > 0 then round(100.0 * agg.ans / agg.n, 0) else null end,
         coalesce(agg.talk,0),
         case when coalesce(agg.ans,0) > 0 then (agg.talk / agg.ans)::int else 0 end,
         coalesce(agg.leads,0), coalesce(bk.b,0), coalesce(miss.m,0)
    from people p join public.sales s on s.id = p.id
    left join agg on agg.sales_id = s.id left join bk on bk.sales_id = s.id left join miss on miss.sales_id = s.id
   order by coalesce(agg.n,0) desc, 2;
end $$;
revoke all on function public.call_team_report(timestamptz, timestamptz, bigint) from public, anon;
grant execute on function public.call_team_report(timestamptz, timestamptz, bigint) to authenticated;

create or replace function public.call_funnel(p_from timestamptz, p_to timestamptz, p_sales_id bigint default null)
returns table (step text, label text, leads integer, sort integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  return query
  with calls as (select * from public.call_attempts c where c.direction = 'outbound' and c.contact_id is not null
                   and c.started_at >= p_from and c.started_at < p_to and (p_sales_id is null or c.sales_id = p_sales_id)),
  res as (select * from public.call_results r where r.called_at >= p_from and r.called_at < p_to
            and (p_sales_id is null or r.sales_id = p_sales_id)),
  contacted as (select contact_id from calls union select contact_id from res),
  reached as (select contact_id from calls where result = 'answered' union select contact_id from res where result = 'reached'),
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
end $$;
revoke all on function public.call_funnel(timestamptz, timestamptz, bigint) from public, anon;
grant execute on function public.call_funnel(timestamptz, timestamptz, bigint) to authenticated;
