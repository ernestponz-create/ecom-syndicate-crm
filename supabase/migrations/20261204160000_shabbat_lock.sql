-- Shabbat lock core: windows, switch, lock function, status RPC, restrictive RLS on every public table
create table if not exists public.shabbat_windows(
  starts_at timestamptz not null,
  ends_at   timestamptz not null,
  label     text,
  source    text default 'hebcal',
  primary key (starts_at)
);
alter table public.shabbat_windows enable row level security;

create table if not exists public.crm_lock_settings(
  id int primary key default 1 check (id=1),
  mode text not null default 'auto' check (mode in ('auto','force_open','force_closed')),
  note text,
  updated_at timestamptz default now(),
  last_sync_at timestamptz,
  last_sync_status text
);
alter table public.crm_lock_settings enable row level security;
insert into public.crm_lock_settings(id,mode,note) values (1,'auto','EMERGENCY SWITCH: update crm_lock_settings set mode=''force_open'' to reopen the CRM now; ''auto'' = follow Shabbat times; ''force_closed'' = lock now') on conflict do nothing;

create or replace function public.crm_is_locked() returns boolean
language sql stable security definer set search_path=public as $$
  select case (select mode from public.crm_lock_settings where id=1)
    when 'force_open' then false
    when 'force_closed' then true
    else exists(select 1 from public.shabbat_windows where now() >= starts_at and now() < ends_at)
  end
$$;
revoke all on function public.crm_is_locked() from public;
grant execute on function public.crm_is_locked() to anon, authenticated, service_role;

-- public status for the closed screen (no private data)
create or replace function public.crm_lock_status() returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'locked', public.crm_is_locked(),
    'mode', (select mode from public.crm_lock_settings where id=1),
    'reopens_at', (select ends_at from public.shabbat_windows where now() >= starts_at and now() < ends_at limit 1),
    'next_start', (select starts_at from public.shabbat_windows where starts_at > now() order by starts_at limit 1),
    'next_end', (select ends_at from public.shabbat_windows where starts_at > now() order by starts_at limit 1),
    'server_time', now())
$$;
grant execute on function public.crm_lock_status() to anon, authenticated, service_role;

-- restrictive policy on every public table with RLS (anon + signed-in users); service_role bypasses RLS
do $$ declare t record; begin
  for t in select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and c.relrowsecurity
  loop
    execute format('drop policy if exists shabbat_lock on public.%I', t.relname);
    execute format('create policy shabbat_lock on public.%I as restrictive for all to anon, authenticated using (not public.crm_is_locked()) with check (not public.crm_is_locked())', t.relname);
  end loop;
end $$;
drop policy if exists shabbat_lock on storage.objects;
create policy shabbat_lock on storage.objects as restrictive for all to anon, authenticated using (not public.crm_is_locked()) with check (not public.crm_is_locked());
insert into public.shabbat_windows(starts_at,ends_at,label,source) values
 ('2026-12-04 16:16:00+02','2026-12-05 17:18:00+02','Vayeshev (Chanukah)','manual-hebcal-arad')
on conflict (starts_at) do update set ends_at=excluded.ends_at;
-- Owner-run views bypass RLS: wrap them so they return nothing while locked
do $$ declare v text; d text; begin
  foreach v in array array['contact_ad_tracking','contact_attribution','activity_log','meetings_app','call_check'] loop
    d := rtrim(pg_get_viewdef(('public.'||v)::regclass), '; '||E'\n');
    if d like '%crm_is_locked%' then continue; end if;
    execute format('create or replace view public.%I as select * from (%s) shabbat_guard where not public.crm_is_locked()', v, d);
  end loop;
end $$;

-- Signed-in RPCs: refuse while locked (plpgsql functions: inject a guard at the top of the body)
do $$ declare f text; d text; begin
  foreach f in array array['add_journey_tag','call_funnel','call_team_report','claim_lead','contact_call_timeline','record_call_outcome'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=f;
    if d like '%CRM_CLOSED_FOR_SHABBAT%' then continue; end if;
    d := regexp_replace(d, E'\\mBEGIN\\M', E'BEGIN\n  IF public.crm_is_locked() THEN RAISE EXCEPTION ''CRM_CLOSED_FOR_SHABBAT'' USING ERRCODE = ''P0001''; END IF;', 'i');
    execute d;
  end loop;
end $$;
do $$ declare d text; begin
  select pg_get_functiondef('public.my_pending_call_outcomes'::regproc) into d;
  if d not like '%crm_is_locked%' then
    d := replace(d, 'order by c.started_at'||E'\n$function$', 'and not public.crm_is_locked()'||E'\n   order by c.started_at'||E'\n$function$');
    execute d;
  end if;
end $$;
-- Weekly auto-recompute from the free Hebcal API (Arad coordinates, candle lighting 18 min before sunset, havdalah = tzeit 42 min)
create or replace function public.sync_shabbat_windows(p_days int default 400) returns text
language plpgsql security definer set search_path=public, extensions as $$
declare
  r record; body jsonb; it jsonb; cand timestamptz; n int := 0; url text; resp record;
begin
  url := 'https://www.hebcal.com/hebcal?v=1&cfg=json&c=on&geo=pos&latitude=31.2588&longitude=35.2128&tzid=Asia/Jerusalem&b=18&m=42&s=off&maj=off&min=off&mod=off&nx=off&mf=off&ss=off&i=on'
         || '&start=' || to_char((now() at time zone 'Asia/Jerusalem')::date - 1,'YYYY-MM-DD')
         || '&end='   || to_char((now() at time zone 'Asia/Jerusalem')::date + p_days,'YYYY-MM-DD');
  select * into resp from extensions.http(('GET',url,array[extensions.http_header('User-Agent','ecom-syndicate-crm')],null,null)::extensions.http_request);
  if resp.status <> 200 then
    update crm_lock_settings set last_sync_at=now(), last_sync_status='FAILED http '||resp.status where id=1;
    return 'failed '||resp.status;
  end if;
  body := resp.content::jsonb;
  cand := null;
  for it in select value from jsonb_array_elements(body->'items') loop
    if it->>'category'='candles' then
      -- Shabbat only: Friday candle lighting (Israel date)
      if extract(isodow from ((it->>'date')::timestamptz at time zone 'Asia/Jerusalem')) = 5 then cand := (it->>'date')::timestamptz; else cand := null; end if;
    elsif it->>'category'='havdalah' and cand is not null then
      insert into shabbat_windows(starts_at,ends_at,label,source) values (cand,(it->>'date')::timestamptz,'Shabbat (Arad)','hebcal-auto')
        on conflict (starts_at) do update set ends_at=excluded.ends_at, source='hebcal-auto';
      n := n+1; cand := null;
    end if;
  end loop;
  update crm_lock_settings set last_sync_at=now(), last_sync_status='ok: '||n||' Shabbat windows' where id=1;
  return 'ok '||n;
end $$;
revoke all on function public.sync_shabbat_windows(int) from public, anon, authenticated;
create or replace function public.crm_auth_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
  if public.crm_is_locked() then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'The CRM is closed for Shabbat. It reopens after Shabbat ends (Israel time).'));
  end if;
  return event;
end $$;
revoke all on function public.crm_auth_hook(jsonb) from public, anon, authenticated;
grant execute on function public.crm_auth_hook(jsonb) to supabase_auth_admin;

-- while locked, end every signed-in session (runs each minute)
create or replace function public.crm_enforce_lock() returns void
language plpgsql security definer set search_path=public, auth as $$
begin
  if public.crm_is_locked() then
    delete from auth.sessions;
  end if;
end $$;
revoke all on function public.crm_enforce_lock() from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname in ('crm-shabbat-enforce','crm-shabbat-sync');
select cron.schedule('crm-shabbat-enforce','* * * * *','select public.crm_enforce_lock()');
select cron.schedule('crm-shabbat-sync','30 1 * * *','select public.sync_shabbat_windows()');
