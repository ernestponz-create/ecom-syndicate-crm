-- MissionCtrl live presenter attendance view & finalize workflow.
alter table public.missionctrl_webinar_sessions
  add column if not exists attendance_finalized_at timestamptz,
  add column if not exists attendance_finalized_by uuid,
  add column if not exists finalize_reminder_sent_at timestamptz;

alter table public.missionctrl_webinar_registrations
  add column if not exists attended boolean,
  add column if not exists auto_joined_at timestamptz,
  add column if not exists manual_override boolean not null default false,
  add column if not exists is_walk_in boolean not null default false;

-- Allow any active CRM staff (presenters) to mark attendance and add walk-ins
drop policy if exists "webinar registrations staff update" on public.missionctrl_webinar_registrations;
create policy "webinar registrations staff update" on public.missionctrl_webinar_registrations
  for update to authenticated
  using (public.crm_is_active_staff())
  with check (public.crm_is_active_staff());

drop policy if exists "webinar registrations staff insert" on public.missionctrl_webinar_registrations;
create policy "webinar registrations staff insert" on public.missionctrl_webinar_registrations
  for insert to authenticated
  with check (public.crm_is_active_staff());

grant insert, update on public.missionctrl_webinar_registrations to authenticated;
grant usage, select on sequence public.missionctrl_webinar_registrations_id_seq to authenticated;

-- RPC: Add a walk-in attendee (callable by any active CRM staff)
create or replace function public.missionctrl_add_webinar_walkin(
  p_session_id uuid,
  p_name text,
  p_email text
) returns public.missionctrl_webinar_registrations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := trim(coalesce(p_name, ''));
  v_contact_id bigint;
  v_row public.missionctrl_webinar_registrations;
begin
  if not public.crm_is_active_staff() then
    raise exception 'Active staff required';
  end if;
  if v_name = '' and v_email = '' then
    raise exception 'Name or email is required';
  end if;

  if v_email <> '' then
    select c.id into v_contact_id
      from public.contacts c
     where exists (
       select 1
         from jsonb_array_elements(coalesce(c.email_jsonb, '[]'::jsonb)) elem
        where lower(trim(elem->>'email')) = v_email
     )
     limit 1;
  end if;

  if v_contact_id is not null then
    insert into public.missionctrl_webinar_registrations
      (session_id, contact_id, registrant_name, registrant_email, is_test, attended, manual_override, is_walk_in)
    values
      (p_session_id, v_contact_id, nullif(v_name, ''), nullif(v_email, ''), false, true, true, true)
    on conflict (session_id, contact_id) where contact_id is not null
    do update set
      attended = true,
      manual_override = true,
      registrant_name = coalesce(nullif(v_name, ''), public.missionctrl_webinar_registrations.registrant_name),
      registrant_email = coalesce(nullif(v_email, ''), public.missionctrl_webinar_registrations.registrant_email)
    returning * into v_row;
  else
    insert into public.missionctrl_webinar_registrations
      (session_id, contact_id, registrant_name, registrant_email, is_test, attended, manual_override, is_walk_in)
    values
      (p_session_id, null, nullif(v_name, ''), nullif(v_email, ''), false, true, true, true)
    returning * into v_row;
  end if;

  return v_row;
end;
$$;

revoke all on function public.missionctrl_add_webinar_walkin(uuid, text, text) from public, anon;
grant execute on function public.missionctrl_add_webinar_walkin(uuid, text, text) to authenticated, service_role;

-- RPC: Finalize attendance for a session (callable by any active CRM staff)
-- Marks everyone unchecked as no-show (attended = false), writes webinar_attended / webinar_no_show
-- to missionctrl_contacts and missionctrl_events, and stamps attendance_finalized_at (the sole trigger
-- for no-show replay emails ~1 hour later).
create or replace function public.missionctrl_finalize_webinar_attendance(
  p_session_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attended integer := 0;
  v_no_show integer := 0;
  v_now timestamptz := now();
  r record;
begin
  if not public.crm_is_active_staff() then
    raise exception 'Active staff required';
  end if;

  -- Mark all unchecked registrations as confirmed no-shows
  update public.missionctrl_webinar_registrations
     set attended = false
   where session_id = p_session_id
     and attended is null;

  for r in
    select id, contact_id, coalesce(attended, false) as did_attend, is_test
      from public.missionctrl_webinar_registrations
     where session_id = p_session_id
       and not is_test
  loop
    if r.did_attend then
      v_attended := v_attended + 1;
      if r.contact_id is not null then
        update public.missionctrl_contacts
           set webinar_attended = true,
               webinar_no_show = false,
               last_event_at = v_now,
               updated_at = v_now
         where contact_id = r.contact_id;
        insert into public.missionctrl_events (contact_id, event, matched_by, payload)
        values (r.contact_id, 'webinar_attended', 'presenter_finalize', jsonb_build_object('session_id', p_session_id));
      end if;
    else
      v_no_show := v_no_show + 1;
      if r.contact_id is not null then
        update public.missionctrl_contacts
           set webinar_no_show = case when webinar_attended then false else true end,
               last_event_at = v_now,
               updated_at = v_now
         where contact_id = r.contact_id;
        insert into public.missionctrl_events (contact_id, event, matched_by, payload)
        values (r.contact_id, 'webinar_no_show', 'presenter_finalize', jsonb_build_object('session_id', p_session_id));
      end if;
    end if;
  end loop;

  update public.missionctrl_webinar_sessions
     set attendance_finalized_at = v_now,
         attendance_finalized_by = auth.uid()
   where id = p_session_id;

  return jsonb_build_object(
    'session_id', p_session_id,
    'attended_count', v_attended,
    'no_show_count', v_no_show,
    'finalized_at', v_now
  );
end;
$$;

revoke all on function public.missionctrl_finalize_webinar_attendance(uuid) from public, anon;
grant execute on function public.missionctrl_finalize_webinar_attendance(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
