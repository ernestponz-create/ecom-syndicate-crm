-- Unanswered-lead fixes (2026-12-02, approved by Gavriel via Ava). $0, no new services.
--  1. Speed to lead: lead_notifications (in-app) + targeted Web Push to the assigned rep only
--     (never admins, i.e. never Gavriel) when a lead is created for / reassigned to a rep.
--  3. Required call result: call_results, PBX call log copy (pbx_calls, admin-only),
--     extension map (sales_extensions), and the call_check mismatch view.
--  4. Invalid numbers: contacts.phone_invalid (+ reason/at), set by a number check on save
--     and by an "Invalid" call result; exposed on contacts_summary / contacts_app.
--  (2. Lead local time / calling-hours guard is frontend only.)
-- Idempotent. Backup taken before applying: crm-lead-fixes/backup-20261202/.

-- ---------------------------------------------------------------- helpers
create or replace function public.current_sales_id()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.sales where user_id = auth.uid() limit 1
$$;
revoke all on function public.current_sales_id() from public, anon;
grant execute on function public.current_sales_id() to authenticated, service_role;

-- Digits used to match a CRM number with a PBX number: the last 10 digits for NANP,
-- otherwise all digits. Handles "p:+1..." Meta CSV prefixes and formatting.
create or replace function public.esy_phone_key(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when d = '' then null
    when length(d) = 11 and left(d, 1) = '1' then substr(d, 2)
    when length(d) = 10 then d
    else d
  end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- Basic number check (no paid lookup): NANP numbers need a 10-digit number with a valid
-- area code and exchange shape; numbers written with + / 00 and a non-1 country code need
-- 8-15 digits.
create or replace function public.esy_phone_is_valid(p text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  raw text := btrim(regexp_replace(coalesce(p, ''), '^\s*p:', '', 'i'));
  d text := regexp_replace(raw, '\D', '', 'g');
begin
  if d = '' then
    return false;
  end if;
  if left(raw, 2) = '00' then
    d := substr(d, 3);
    raw := '+' || d;
  end if;
  if left(raw, 1) = '+' and left(d, 1) <> '1' then
    return length(d) between 8 and 15;
  end if;
  if length(d) = 11 and left(d, 1) = '1' then
    d := substr(d, 2);
  end if;
  if length(d) <> 10 then
    return false;
  end if;
  return d ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$'
    and substr(d, 2, 2) <> '11'                       -- N11 is not an area code
    and not (substr(d, 4, 3) = '555' and substr(d, 7, 2) = '01'); -- 555-01xx fictional
end;
$$;

-- ---------------------------------------------------------------- 4. invalid numbers
alter table public.contacts
  add column if not exists phone_invalid boolean not null default false,
  add column if not exists phone_invalid_reason text,
  add column if not exists phone_invalid_at timestamptz;

create or replace function public.esy_phone_validity()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_has_phone boolean;
  v_any_valid boolean;
begin
  if tg_op = 'UPDATE' and new.phone_jsonb is not distinct from old.phone_jsonb then
    return new; -- number unchanged: keep any manual / call-result flag as is
  end if;
  select count(*) > 0, coalesce(bool_or(public.esy_phone_is_valid(e ->> 'number')), false)
    into v_has_phone, v_any_valid
    from jsonb_array_elements(
      case when jsonb_typeof(new.phone_jsonb) = 'array' then new.phone_jsonb else '[]'::jsonb end
    ) e
   where coalesce(btrim(e ->> 'number'), '') <> '';
  if v_has_phone and not v_any_valid then
    new.phone_invalid := true;
    new.phone_invalid_reason := 'Failed the number check';
    new.phone_invalid_at := now();
  elsif tg_op = 'UPDATE' or not coalesce(new.phone_invalid, false) then
    -- New or changed number that passes the check: clear the old flag.
    new.phone_invalid := false;
    new.phone_invalid_reason := null;
    new.phone_invalid_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists "06_phone_validity" on public.contacts;
create trigger "06_phone_validity"
  before insert or update of phone_jsonb on public.contacts
  for each row execute function public.esy_phone_validity();

-- contacts uses column-level grants (20261130233000_hide_ad_tracking), and the views are
-- security_invoker, so the new columns must be granted or every contacts read fails (403).
grant select (phone_invalid, phone_invalid_reason, phone_invalid_at),
      insert (phone_invalid, phone_invalid_reason, phone_invalid_at),
      update (phone_invalid, phone_invalid_reason, phone_invalid_at)
  on public.contacts to authenticated;

-- Backfill: run the check on existing numbers (only sets flags; does not change numbers).
update public.contacts c
   set phone_invalid = true,
       phone_invalid_reason = 'Failed the number check',
       phone_invalid_at = now()
 where not c.phone_invalid
   and exists (select 1 from jsonb_array_elements(coalesce(c.phone_jsonb, '[]'::jsonb)) e
                where coalesce(btrim(e ->> 'number'), '') <> '')
   and not exists (select 1 from jsonb_array_elements(coalesce(c.phone_jsonb, '[]'::jsonb)) e
                    where public.esy_phone_is_valid(e ->> 'number'));

-- Same views as before, new columns appended at the end.
create or replace view public.contacts_summary with (security_invoker = on) as
select
    co.id,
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
    (jsonb_path_query_array(co.email_jsonb, '$[*]."email"'))::text as email_fts,
    (jsonb_path_query_array(co.phone_jsonb, '$[*]."number"'))::text as phone_fts,
    c.name as company_name,
    count(distinct t.id) filter (where t.done_date is null) as nb_tasks,
    co.lead_source,
    co.readiness,
    co.situation,
    co.timeline,
    co.goal,
    co.phone_invalid,
    co.phone_invalid_reason,
    co.phone_invalid_at
from public.contacts co
    left join public.tasks t on co.id = t.contact_id
    left join public.companies c on co.company_id = c.id
group by co.id, c.name;

create or replace view public.contacts_app with (security_invoker = on) as
select
    id,
    first_name,
    last_name,
    gender,
    title,
    background,
    avatar,
    first_seen,
    last_seen,
    has_newsletter,
    status,
    tags,
    company_id,
    sales_id,
    linkedin_url,
    email_jsonb,
    phone_jsonb,
    lead_source,
    readiness,
    situation,
    timeline,
    goal,
    submitted_at,
    phone_invalid,
    phone_invalid_reason,
    phone_invalid_at
from public.contacts;

-- ---------------------------------------------------------------- 1. speed to lead
create table if not exists public.lead_notifications (
  id bigint generated always as identity primary key,
  sales_id bigint not null references public.sales (id) on delete cascade,
  contact_id bigint not null references public.contacts (id) on delete cascade,
  kind text not null check (kind in ('new_lead', 'assigned')),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists lead_notifications_sales_unread_idx
  on public.lead_notifications (sales_id, created_at desc) where read_at is null;

alter table public.lead_notifications enable row level security;
drop policy if exists "lead_notifications select own" on public.lead_notifications;
create policy "lead_notifications select own" on public.lead_notifications
  for select to authenticated using (sales_id = (select public.current_sales_id()));
drop policy if exists "lead_notifications update own" on public.lead_notifications;
create policy "lead_notifications update own" on public.lead_notifications
  for update to authenticated
  using (sales_id = (select public.current_sales_id()))
  with check (sales_id = (select public.current_sales_id()));
revoke all on public.lead_notifications from anon, authenticated;
grant select on public.lead_notifications to authenticated;
grant update (read_at) on public.lead_notifications to authenticated;
grant all on public.lead_notifications to service_role;

create or replace function public.esy_notify_assigned_rep()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rep record;
  v_secret text;
  v_kind text;
begin
  begin
    if new.sales_id is null then
      return null;
    end if;
    if tg_op = 'UPDATE' and old.sales_id is not distinct from new.sales_id then
      return null;
    end if;
    select id, user_id, administrator, disabled into v_rep
      from public.sales where id = new.sales_id;
    -- Reps only: never admins (Gavriel), never disabled users, not when you assign yourself.
    if v_rep.id is null or v_rep.administrator or v_rep.disabled then
      return null;
    end if;
    if v_rep.user_id is not distinct from auth.uid() then
      return null;
    end if;
    v_kind := case when tg_op = 'INSERT' then 'new_lead' else 'assigned' end;
    insert into public.lead_notifications (sales_id, contact_id, kind)
      values (v_rep.id, new.id, v_kind);

    select decrypted_secret into v_secret
      from vault.decrypted_secrets where name = 'push_webhook_secret' limit 1;
    if v_secret is not null and v_rep.user_id is not null then
      perform net.http_post(
        url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/push-new-lead',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
        body := jsonb_build_object(
          'count', 1,
          'kind', v_kind,
          'target_user_ids', jsonb_build_array(v_rep.user_id),
          'leads', jsonb_build_array(jsonb_build_object(
            'id', new.id, 'first_name', new.first_name, 'last_name', new.last_name,
            'email_jsonb', new.email_jsonb, 'phone_jsonb', new.phone_jsonb))
        ),
        timeout_milliseconds := 5000
      );
    end if;
  exception when others then
    raise warning 'esy_notify_assigned_rep failed: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.esy_notify_assigned_rep() from public, anon, authenticated;

drop trigger if exists "92_notify_assigned_rep" on public.contacts;
create trigger "92_notify_assigned_rep"
  after insert or update of sales_id on public.contacts
  for each row execute function public.esy_notify_assigned_rep();

-- ---------------------------------------------------------------- 3. call results + PBX check
create table if not exists public.sales_extensions (
  sales_id bigint primary key references public.sales (id) on delete cascade,
  extension text not null unique,
  updated_at timestamptz not null default now()
);
alter table public.sales_extensions enable row level security;
drop policy if exists "sales_extensions read" on public.sales_extensions;
create policy "sales_extensions read" on public.sales_extensions
  for select to authenticated using (true);
drop policy if exists "sales_extensions admin write" on public.sales_extensions;
create policy "sales_extensions admin write" on public.sales_extensions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.sales_extensions from anon;
grant select, insert, update, delete on public.sales_extensions to authenticated;
grant all on public.sales_extensions to service_role;

-- Extension map confirmed 2 Dec 2026 (plans/phone-handouts/README.md).
insert into public.sales_extensions (sales_id, extension)
select s.id, m.ext
  from (values ('ernestponz@gmail.com', '100'), ('devynbirman6@gmail.com', '101'),
               ('carlypgoldberg@gmail.com', '102'), ('daphnarrubin@gmail.com', '103'),
               ('tramp50000@gmail.com', '104'), ('advadabahmb@gmail.com', '105')) m(email, ext)
  join public.sales s on lower(s.email) = m.email
on conflict do nothing;

-- Copy of the FreePBX call log (CDR). Written only by the cdr-ingest Edge Function.
-- Admins only: salespeople never see call logs.
create table if not exists public.pbx_calls (
  cdr_key text primary key,            -- uniqueid + destination channel (ring groups share a uniqueid)
  uniqueid text not null,
  started_at timestamptz not null,
  extension text,
  direction text not null check (direction in ('outbound', 'inbound', 'internal')),
  src text,
  dst text,
  dst_key text,
  disposition text,
  duration integer,
  billsec integer,
  did text,
  imported_at timestamptz not null default now()
);
create index if not exists pbx_calls_ext_time_idx on public.pbx_calls (extension, started_at);
create index if not exists pbx_calls_dst_key_idx on public.pbx_calls (dst_key, started_at);
alter table public.pbx_calls enable row level security;
drop policy if exists "pbx_calls admin read" on public.pbx_calls;
create policy "pbx_calls admin read" on public.pbx_calls
  for select to authenticated using (public.is_admin());
revoke all on public.pbx_calls from anon, authenticated;
grant select on public.pbx_calls to authenticated;
grant all on public.pbx_calls to service_role;

create table if not exists public.pbx_sync_state (
  id integer primary key default 1 check (id = 1),
  covered_until timestamptz,
  last_synced_at timestamptz,
  last_rows integer,
  last_source text,
  results_required_since timestamptz not null default now()
);
insert into public.pbx_sync_state (id) values (1) on conflict (id) do nothing;
alter table public.pbx_sync_state enable row level security;
drop policy if exists "pbx_sync_state read" on public.pbx_sync_state;
create policy "pbx_sync_state read" on public.pbx_sync_state
  for select to authenticated using (true);
revoke all on public.pbx_sync_state from anon, authenticated;
grant select on public.pbx_sync_state to authenticated;
grant all on public.pbx_sync_state to service_role;

create table if not exists public.call_results (
  id bigint generated always as identity primary key,
  contact_id bigint not null references public.contacts (id) on delete cascade,
  sales_id bigint not null default public.current_sales_id() references public.sales (id),
  phone text,
  result text not null check (result in ('reached', 'voicemail', 'no_answer', 'invalid')),
  note text,
  called_at timestamptz not null default now(),
  source text not null default 'manual' check (source in ('click', 'manual')),
  created_at timestamptz not null default now()
);
create index if not exists call_results_contact_idx on public.call_results (contact_id, called_at desc);
create index if not exists call_results_sales_idx on public.call_results (sales_id, called_at desc);
alter table public.call_results enable row level security;
drop policy if exists "call_results read" on public.call_results;
create policy "call_results read" on public.call_results
  for select to authenticated using (true);
drop policy if exists "call_results insert own" on public.call_results;
create policy "call_results insert own" on public.call_results
  for insert to authenticated
  with check (sales_id = (select public.current_sales_id()) or public.is_admin());
drop policy if exists "call_results update own" on public.call_results;
create policy "call_results update own" on public.call_results
  for update to authenticated
  using (sales_id = (select public.current_sales_id()) or public.is_admin())
  with check (sales_id = (select public.current_sales_id()) or public.is_admin());
drop policy if exists "call_results delete admin" on public.call_results;
create policy "call_results delete admin" on public.call_results
  for delete to authenticated using (public.is_admin());
revoke all on public.call_results from anon;
grant select, insert, update, delete on public.call_results to authenticated;
grant all on public.call_results to service_role;

-- An "Invalid" result flags the lead's number so it drops out of the call list.
create or replace function public.esy_call_result_invalid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.result = 'invalid' then
    update public.contacts
       set phone_invalid = true,
           phone_invalid_reason = 'Marked Invalid after a call by '
             || coalesce((select btrim(first_name || ' ' || coalesce(last_name, ''))
                            from public.sales where id = new.sales_id), 'a rep'),
           phone_invalid_at = now()
     where id = new.contact_id;
  end if;
  return null;
end;
$$;
revoke all on function public.esy_call_result_invalid() from public, anon, authenticated;
drop trigger if exists "10_call_result_invalid" on public.call_results;
create trigger "10_call_result_invalid"
  after insert or update of result on public.call_results
  for each row execute function public.esy_call_result_invalid();

-- Lead numbers as match keys.
create or replace view public.contact_phone_keys with (security_invoker = on) as
select distinct c.id as contact_id, public.esy_phone_key(e ->> 'number') as phone_key
  from public.contacts c,
       jsonb_array_elements(case when jsonb_typeof(c.phone_jsonb) = 'array'
                                 then c.phone_jsonb else '[]'::jsonb end) e
 where public.esy_phone_key(e ->> 'number') is not null;
revoke all on public.contact_phone_keys from anon;
grant select on public.contact_phone_keys to authenticated, service_role;

-- Mismatch report. Runs as the view owner so it can read pbx_calls, but only returns
-- rows for admins (everything) or for the signed-in rep (their own rows).
--   result_no_call : a call result with no PBX call from the rep's extension to that
--                    number within 3 hours either side
--   note_no_call   : a rep's call-type note ("no answer", "voicemail", ...) with no PBX
--                    call from their extension to that lead within 3 hours either side
--   call_no_result : a PBX call from a rep's extension to a lead with no call result
--                    within 3 hours (only for calls after results became required)
-- Rows newer than the last PBX sync are left out (not checked yet).
create or replace view public.call_check as
with st as (select covered_until, results_required_since from public.pbx_sync_state where id = 1),
first_call as (select min(started_at) as t from public.pbx_calls),
r as (
  select 'result_no_call'::text as kind, cr.id as ref_id, cr.sales_id, cr.contact_id,
         cr.phone, cr.called_at as at, 'Result "' || replace(cr.result, '_', ' ') || '"'
           || coalesce(': ' || nullif(cr.note, ''), '') as detail
    from public.call_results cr, st
   where cr.called_at <= st.covered_until
     and not exists (
       select 1 from public.pbx_calls p
         join public.sales_extensions se on se.extension = p.extension and se.sales_id = cr.sales_id
        where p.dst_key = public.esy_phone_key(cr.phone)
          and p.started_at between cr.called_at - interval '3 hours' and cr.called_at + interval '3 hours')
),
n as (
  select 'note_no_call'::text, cn.id, cn.sales_id, cn.contact_id,
         (select string_agg(e ->> 'number', ', ') from jsonb_array_elements(coalesce(c.phone_jsonb, '[]'::jsonb)) e),
         cn.date, 'Note: ' || left(cn.text, 120)
    from public.contact_notes cn
    join public.contacts c on c.id = cn.contact_id
    join public.sales s on s.id = cn.sales_id and not s.administrator
    cross join st cross join first_call
   where cn.date >= first_call.t
     and cn.date <= st.covered_until
     and cn.text ~* '(no answer|answer|voice ?mail|\mvm\M|mailbox|busy|not in service|wrong number|disconnected|spoke|call ?back|\mrings?\M|screening|hung up|picked up)'
     and not exists (
       select 1 from public.pbx_calls p
         join public.sales_extensions se on se.extension = p.extension and se.sales_id = cn.sales_id
         join public.contact_phone_keys k on k.contact_id = cn.contact_id and k.phone_key = p.dst_key
        where p.started_at between cn.date - interval '3 hours' and cn.date + interval '3 hours')
),
c as (
  select 'call_no_result'::text, null::bigint, se.sales_id, k.contact_id, p.dst, p.started_at,
         'PBX call, ' || coalesce(p.disposition, '?') || ', talk ' || coalesce(p.billsec, 0) || 's (ext '
           || p.extension || ')'
    from public.pbx_calls p
    join public.sales_extensions se on se.extension = p.extension
    join public.contact_phone_keys k on k.phone_key = p.dst_key
    cross join st
   where p.direction = 'outbound'
     and p.started_at >= st.results_required_since
     and not exists (
       select 1 from public.call_results cr
        where cr.sales_id = se.sales_id and cr.contact_id = k.contact_id
          and cr.called_at between p.started_at - interval '3 hours' and p.started_at + interval '3 hours')
),
u as (select * from r union all select * from n union all select * from c)
select row_number() over (order by u.at desc, u.kind) as id,
       u.kind, u.ref_id, u.sales_id,
       btrim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')) as sales_name,
       u.contact_id,
       btrim(coalesce(ct.first_name, '') || ' ' || coalesce(nullif(ct.last_name, '-'), '')) as contact_name,
       u.phone, u.at, u.detail
  from u
  left join public.sales s on s.id = u.sales_id
  left join public.contacts ct on ct.id = u.contact_id
 where public.is_admin() or u.sales_id = public.current_sales_id();
revoke all on public.call_check from anon, authenticated;
grant select on public.call_check to authenticated, service_role;
