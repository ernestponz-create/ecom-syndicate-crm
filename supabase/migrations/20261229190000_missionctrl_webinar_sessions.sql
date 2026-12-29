-- MissionCtrl webinar sessions (additive).
-- Does not replace activity_log, merge_contacts, missionctrl_upsert, or any existing view.
-- Contact merge: registrations use ON DELETE SET NULL so deleting the loser contact cannot
-- fail the merge. The merge_contacts edge function reassigns rows to the winner first.
-- Snapshots of name/email keep the registrant list readable if a contact row is gone.

create or replace function public.crm_is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.sales
    where user_id = auth.uid()
      and not coalesce(disabled, false)
  );
$$;

revoke all on function public.crm_is_active_staff() from public;
grant execute on function public.crm_is_active_staff() to authenticated, service_role;

-- Called by the merge_contacts edge function before the loser contact is deleted.
-- SECURITY DEFINER so RLS (select-only for staff) cannot block the reassignment.
create or replace function public.missionctrl_webinar_reassign_contact(
  p_loser bigint,
  p_winner bigint
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_loser is null or p_winner is null or p_loser = p_winner then
    return;
  end if;
  delete from public.missionctrl_webinar_registrations r
   where r.contact_id = p_loser
     and exists (
       select 1
         from public.missionctrl_webinar_registrations w
        where w.contact_id = p_winner
          and w.session_id = r.session_id
     );
  update public.missionctrl_webinar_registrations
     set contact_id = p_winner
   where contact_id = p_loser;
end;
$$;

revoke all on function public.missionctrl_webinar_reassign_contact(bigint, bigint) from public, anon;
grant execute on function public.missionctrl_webinar_reassign_contact(bigint, bigint) to authenticated, service_role;

create table if not exists public.missionctrl_webinar_sessions (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  timezone text not null,
  duration_minutes integer not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint missionctrl_webinar_sessions_duration_chk
    check (duration_minutes >= 1 and duration_minutes <= 1440),
  constraint missionctrl_webinar_sessions_timezone_chk
    check (char_length(timezone) between 1 and 80)
);

create index if not exists missionctrl_webinar_sessions_starts_idx
  on public.missionctrl_webinar_sessions (starts_at);

create table if not exists public.missionctrl_webinar_registrations (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.missionctrl_webinar_sessions(id) on delete restrict,
  contact_id bigint references public.contacts(id) on delete set null,
  registrant_name text,
  registrant_email text,
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists missionctrl_webinar_registrations_session_contact_uidx
  on public.missionctrl_webinar_registrations (session_id, contact_id)
  where contact_id is not null;

create index if not exists missionctrl_webinar_registrations_session_idx
  on public.missionctrl_webinar_registrations (session_id, created_at desc);

create or replace function public.missionctrl_webinar_sessions_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'invalid timezone';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists missionctrl_webinar_sessions_guard on public.missionctrl_webinar_sessions;
create trigger missionctrl_webinar_sessions_guard
  before insert or update on public.missionctrl_webinar_sessions
  for each row execute function public.missionctrl_webinar_sessions_guard();

alter table public.missionctrl_webinar_sessions enable row level security;
alter table public.missionctrl_webinar_registrations enable row level security;

drop policy if exists "webinar sessions read" on public.missionctrl_webinar_sessions;
create policy "webinar sessions read" on public.missionctrl_webinar_sessions
  for select to authenticated
  using (public.crm_is_active_staff());

drop policy if exists "webinar sessions admin insert" on public.missionctrl_webinar_sessions;
create policy "webinar sessions admin insert" on public.missionctrl_webinar_sessions
  for insert to authenticated
  with check (public.is_admin() and public.crm_is_active_staff());

drop policy if exists "webinar sessions admin update" on public.missionctrl_webinar_sessions;
create policy "webinar sessions admin update" on public.missionctrl_webinar_sessions
  for update to authenticated
  using (public.is_admin() and public.crm_is_active_staff())
  with check (public.is_admin() and public.crm_is_active_staff());

drop policy if exists "webinar registrations read" on public.missionctrl_webinar_registrations;
create policy "webinar registrations read" on public.missionctrl_webinar_registrations
  for select to authenticated
  using (public.crm_is_active_staff());

drop policy if exists shabbat_lock on public.missionctrl_webinar_sessions;
create policy shabbat_lock on public.missionctrl_webinar_sessions
  as restrictive for all to anon, authenticated
  using (not public.crm_is_locked())
  with check (not public.crm_is_locked());

drop policy if exists shabbat_lock on public.missionctrl_webinar_registrations;
create policy shabbat_lock on public.missionctrl_webinar_registrations
  as restrictive for all to anon, authenticated
  using (not public.crm_is_locked())
  with check (not public.crm_is_locked());

revoke all on public.missionctrl_webinar_sessions from public, anon, authenticated;
revoke all on public.missionctrl_webinar_registrations from public, anon, authenticated;
grant select, insert, update on public.missionctrl_webinar_sessions to authenticated;
grant select on public.missionctrl_webinar_registrations to authenticated;
grant all on public.missionctrl_webinar_sessions, public.missionctrl_webinar_registrations to service_role;
grant usage, select on sequence public.missionctrl_webinar_registrations_id_seq to service_role;

notify pgrst, 'reload schema';
