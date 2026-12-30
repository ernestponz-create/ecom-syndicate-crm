-- MissionCtrl webinar automation v2:
--   1. Email-only webinar reminders (remove webinar SMS artifacts: missionctrl_sms_opt_outs, sms_from_number)
--   2. Add global replay_video_url to missionctrl_webinar_settings
--   3. Add readiness test tracking + replay_alert_sent_at to missionctrl_webinar_sessions
--   4. Add export_ok to missionctrl_webinar_attendance_logs
--   5. Support 'replay' reminder_type and email-only channel on missionctrl_webinar_reminders
--   6. Update pg_cron tick for 60-min pre-start spin-up and 1h post-end replay window

drop table if exists public.missionctrl_sms_opt_outs;

alter table public.missionctrl_webinar_settings
  drop column if exists sms_from_number,
  add column if not exists replay_video_url text not null default '';

alter table public.missionctrl_webinar_sessions
  add column if not exists readiness_status text check (readiness_status in ('pending','passed','rebuilding','failed')),
  add column if not exists readiness_checked_at timestamptz,
  add column if not exists readiness_details jsonb,
  add column if not exists replay_alert_sent_at timestamptz;

alter table public.missionctrl_webinar_attendance_logs
  add column if not exists export_ok boolean not null default true;

alter table public.missionctrl_webinar_server_state
  add column if not exists rebuild_attempted_for_window timestamptz;

-- Allow 'replay' in reminder_type and restrict channel to 'email'
delete from public.missionctrl_webinar_reminders where channel = 'sms';

alter table public.missionctrl_webinar_reminders
  drop constraint if exists missionctrl_webinar_reminders_reminder_type_check,
  add constraint missionctrl_webinar_reminders_reminder_type_check
    check (reminder_type in ('confirmation','24h','1h','start','replay'));

alter table public.missionctrl_webinar_reminders
  drop constraint if exists missionctrl_webinar_reminders_channel_check,
  add constraint missionctrl_webinar_reminders_channel_check
    check (channel in ('email'));

-- Update pg_cron tick function: 60-min spin-up lead time + post-webinar replay window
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

  -- Server lifecycle: spin up 60 min before start, test at ~40 min, alert at 20 min, teardown 30 min after end
  if coalesce(v_settings.server_automation_enabled, false) then
    if coalesce(v_server.status, 'down') <> 'down' then
      v_need_ops := true;
    elsif exists (
      select 1
        from public.missionctrl_webinar_sessions s
       where s.cancelled_at is null
         and s.starts_at <= now() + interval '65 minutes'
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

  -- Reminders + no-show replay emails (sessions from 26h before start through 24h after end)
  if exists (
    select 1
      from public.missionctrl_webinar_sessions s
     where s.cancelled_at is null
       and s.starts_at <= now() + interval '26 hours'
       and s.starts_at + make_interval(mins => s.duration_minutes) >= now() - interval '24 hours'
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

notify pgrst, 'reload schema';
