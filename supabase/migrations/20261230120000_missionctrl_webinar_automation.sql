-- MissionCtrl webinar automation, reminders, SMS opt-outs, and capacity limits (additive).
-- Adds:
--   1. max_attendees & registration_cap_multiplier on missionctrl_webinar_sessions
--   2. missionctrl_webinar_settings (singleton with real_reminders_enabled flag, default OFF)
--   3. missionctrl_webinar_server_state (singleton tracking shared hourly Jitsi server)
--   4. missionctrl_webinar_attendance_logs (exported CSVs from Jitsi teardown)
--   5. missionctrl_webinar_reminders (idempotent per-registrant email/SMS send log)
--   6. missionctrl_sms_opt_outs (honors STOP replies)
--   7. pg_cron tick function missionctrl_webinar_cron_tick() every 5 minutes

alter table public.missionctrl_webinar_sessions
  add column if not exists max_attendees integer not null default 40,
  add column if not exists registration_cap_multiplier numeric(4,2) not null default 2.50;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'missionctrl_webinar_sessions_max_attendees_chk'
  ) then
    alter table public.missionctrl_webinar_sessions
      add constraint missionctrl_webinar_sessions_max_attendees_chk
      check (max_attendees >= 1 and max_attendees <= 500);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'missionctrl_webinar_sessions_reg_mult_chk'
  ) then
    alter table public.missionctrl_webinar_sessions
      add constraint missionctrl_webinar_sessions_reg_mult_chk
      check (registration_cap_multiplier >= 1.00 and registration_cap_multiplier <= 10.00);
  end if;
end $$;

create or replace function public.missionctrl_session_registration_cap(
  p_max_attendees integer,
  p_multiplier numeric
) returns integer
language sql
immutable
as $$
  select greatest(1, ceil(coalesce(p_max_attendees, 40) * coalesce(p_multiplier, 2.50))::integer);
$$;

create table if not exists public.missionctrl_webinar_settings (
  id integer primary key default 1 check (id = 1),
  real_reminders_enabled boolean not null default false,
  server_automation_enabled boolean not null default true,
  sms_from_number text not null default '+13072187770',
  updated_at timestamptz not null default now()
);

insert into public.missionctrl_webinar_settings (id, real_reminders_enabled, server_automation_enabled, sms_from_number)
values (1, false, true, '+13072187770')
on conflict (id) do nothing;

create table if not exists public.missionctrl_webinar_server_state (
  id integer primary key default 1 check (id = 1),
  status text not null default 'down' check (status in ('down','starting','up','stopping','error')),
  vultr_instance_id text,
  ipv4 text,
  max_participants integer,
  active_session_ids uuid[] not null default '{}',
  started_at timestamptz,
  ready_at timestamptz,
  last_health_check_at timestamptz,
  last_health_ok boolean,
  health_alert_sent_for_window timestamptz,
  last_action text,
  last_error text,
  updated_at timestamptz not null default now()
);

insert into public.missionctrl_webinar_server_state (id, status)
values (1, 'down')
on conflict (id) do nothing;

create table if not exists public.missionctrl_webinar_attendance_logs (
  id bigint generated always as identity primary key,
  session_ids uuid[] not null default '{}',
  vultr_instance_id text,
  exported_at timestamptz not null default now(),
  row_count integer not null default 0,
  csv_content text not null
);

create table if not exists public.missionctrl_webinar_reminders (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.missionctrl_webinar_sessions(id) on delete cascade,
  registration_id bigint not null references public.missionctrl_webinar_registrations(id) on delete cascade,
  contact_id bigint references public.contacts(id) on delete set null,
  reminder_type text not null check (reminder_type in ('confirmation','24h','1h','start')),
  channel text not null check (channel in ('email','sms')),
  recipient text not null,
  status text not null check (status in ('sending','sent','skipped','dry_run','failed')),
  provider_id text,
  error text,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create unique index if not exists missionctrl_webinar_reminders_reg_type_chan_uidx
  on public.missionctrl_webinar_reminders (registration_id, reminder_type, channel);

create index if not exists missionctrl_webinar_reminders_session_status_idx
  on public.missionctrl_webinar_reminders (session_id, status);

create table if not exists public.missionctrl_sms_opt_outs (
  phone_e164 text primary key,
  opted_out_at timestamptz not null default now(),
  reason text not null default 'STOP',
  raw_body text
);

-- RLS
alter table public.missionctrl_webinar_settings enable row level security;
alter table public.missionctrl_webinar_server_state enable row level security;
alter table public.missionctrl_webinar_attendance_logs enable row level security;
alter table public.missionctrl_webinar_reminders enable row level security;
alter table public.missionctrl_sms_opt_outs enable row level security;

drop policy if exists "webinar settings read" on public.missionctrl_webinar_settings;
create policy "webinar settings read" on public.missionctrl_webinar_settings
  for select to authenticated using (public.crm_is_active_staff());

drop policy if exists "webinar settings admin update" on public.missionctrl_webinar_settings;
create policy "webinar settings admin update" on public.missionctrl_webinar_settings
  for update to authenticated
  using (public.is_admin() and public.crm_is_active_staff())
  with check (public.is_admin() and public.crm_is_active_staff());

drop policy if exists "webinar server state read" on public.missionctrl_webinar_server_state;
create policy "webinar server state read" on public.missionctrl_webinar_server_state
  for select to authenticated using (public.crm_is_active_staff());

drop policy if exists "webinar attendance logs read" on public.missionctrl_webinar_attendance_logs;
create policy "webinar attendance logs read" on public.missionctrl_webinar_attendance_logs
  for select to authenticated using (public.crm_is_active_staff());

drop policy if exists "webinar reminders read" on public.missionctrl_webinar_reminders;
create policy "webinar reminders read" on public.missionctrl_webinar_reminders
  for select to authenticated using (public.crm_is_active_staff());

drop policy if exists "sms opt outs read" on public.missionctrl_sms_opt_outs;
create policy "sms opt outs read" on public.missionctrl_sms_opt_outs
  for select to authenticated using (public.crm_is_active_staff());

revoke all on public.missionctrl_webinar_settings,
  public.missionctrl_webinar_server_state,
  public.missionctrl_webinar_attendance_logs,
  public.missionctrl_webinar_reminders,
  public.missionctrl_sms_opt_outs
from public, anon, authenticated;

grant select, update on public.missionctrl_webinar_settings to authenticated;
grant select on public.missionctrl_webinar_server_state,
  public.missionctrl_webinar_attendance_logs,
  public.missionctrl_webinar_reminders,
  public.missionctrl_sms_opt_outs
to authenticated;

grant all on public.missionctrl_webinar_settings,
  public.missionctrl_webinar_server_state,
  public.missionctrl_webinar_attendance_logs,
  public.missionctrl_webinar_reminders,
  public.missionctrl_sms_opt_outs
to service_role;

grant usage, select on sequence public.missionctrl_webinar_attendance_logs_id_seq,
  public.missionctrl_webinar_reminders_id_seq
to service_role;

-- pg_cron tick function: runs every 5 minutes, only invokes Edge Functions when work is due.
create or replace function public.missionctrl_webinar_cron_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_settings record;
  v_server record;
  v_need_ops boolean := false;
  v_need_reminders boolean := false;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets
   where name = 'webinar_cron_secret'
   limit 1;
  if v_secret is null then
    raise warning 'webinar_cron_secret missing in vault';
    return;
  end if;

  select * into v_settings from public.missionctrl_webinar_settings where id = 1;
  select * into v_server from public.missionctrl_webinar_server_state where id = 1;

  -- Check if server lifecycle ops need to run
  if coalesce(v_settings.server_automation_enabled, false) then
    if coalesce(v_server.status, 'down') <> 'down' then
      v_need_ops := true;
    elsif exists (
      select 1
        from public.missionctrl_webinar_sessions s
       where s.cancelled_at is null
         and s.starts_at <= now() + interval '35 minutes'
         and s.starts_at + make_interval(mins => s.duration_minutes + 30) > now()
    ) then
      v_need_ops := true;
    end if;
  end if;

  if v_need_ops then
    perform net.http_post(
      url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/missionctrl-webinar-ops',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      body := jsonb_build_object('action', 'tick', 'source', 'cron'),
      timeout_milliseconds := 60000
    );
  end if;

  -- Check if reminders need to run (upcoming session within 26h or recent registration missing confirmation)
  if exists (
    select 1
      from public.missionctrl_webinar_sessions s
     where s.cancelled_at is null
       and s.starts_at between now() - interval '15 minutes' and now() + interval '26 hours'
  ) or exists (
    select 1
      from public.missionctrl_webinar_registrations r
      join public.missionctrl_webinar_sessions s on s.id = r.session_id
     where s.cancelled_at is null
       and s.starts_at + make_interval(mins => s.duration_minutes) > now()
       and r.created_at > now() - interval '24 hours'
       and not exists (
         select 1
           from public.missionctrl_webinar_reminders m
          where m.registration_id = r.id
            and m.reminder_type = 'confirmation'
            and m.channel = 'email'
       )
  ) then
    v_need_reminders := true;
  end if;

  if v_need_reminders then
    perform net.http_post(
      url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/missionctrl-webinar-reminders',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      body := jsonb_build_object('source', 'cron'),
      timeout_milliseconds := 60000
    );
  end if;
end;
$$;

revoke all on function public.missionctrl_webinar_cron_tick() from public, anon, authenticated;
grant execute on function public.missionctrl_webinar_cron_tick() to service_role;

-- Register pg_cron job idempotently (every 5 minutes)
do $$
begin
  if exists (select 1 from cron.job where jobname = 'missionctrl-webinar-tick') then
    perform cron.unschedule('missionctrl-webinar-tick');
  end if;
  perform cron.schedule(
    'missionctrl-webinar-tick',
    '*/5 * * * *',
    'select public.missionctrl_webinar_cron_tick()'
  );
end $$;

notify pgrst, 'reload schema';
