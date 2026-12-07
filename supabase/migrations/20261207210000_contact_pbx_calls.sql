-- Lead page "Call history" panel in the right-hand column (Mon 7 Dec 2026, asked by Gavriel).
-- One row per PBX call for a lead, newest first, in plain words. Read-only. No tables or views are added, so the
-- Shabbat lock only needs the guard inside this function (CRM_CLOSED_FOR_SHABBAT, same as the other call RPCs).
-- Who may ask: admins for any lead; a rep only for leads assigned to them or not assigned to anyone.
-- Recordings are NOT stored in Supabase; can_play only says "ask the call-recording function" (admins only, last 90 days).
create or replace function public.contact_pbx_calls(p_contact_id bigint)
returns table (call_uniqueid text, started_at timestamptz, direction text, who text, talk_seconds integer,
               result text, can_play boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_me bigint := public.current_sales_id();
  v_admin boolean := public.is_admin();
begin
  if public.crm_is_locked() then raise exception 'CRM_CLOSED_FOR_SHABBAT' using errcode = 'P0001'; end if;
  if v_me is null then raise exception 'not signed in'; end if;
  if not v_admin and not exists (
       select 1 from public.contacts c where c.id = p_contact_id and (c.sales_id = v_me or c.sales_id is null)) then
    raise exception 'NOT_YOUR_LEAD' using errcode = 'P0001';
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
end $$;
revoke all on function public.contact_pbx_calls(bigint) from public, anon;
grant execute on function public.contact_pbx_calls(bigint) to authenticated;
