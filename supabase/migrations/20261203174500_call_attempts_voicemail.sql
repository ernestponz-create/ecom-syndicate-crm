-- Call reports follow-up (3 Dec 2026, ~12:45 PM ET): calls that ended in the PBX voicemail app (lastapp VoiceMail,
-- visible in pbx_calls.cdr_key) show as "voicemail", not "answered" (inbound calls to voicemail 200 were all "answered").
-- Same columns as before (no dependent objects change).
create or replace view public.call_attempts as
with one as (
  select distinct on (p.uniqueid) p.uniqueid, p.started_at, p.extension, p.direction, p.src, p.dst, p.dst_key,
         p.disposition, p.duration, p.billsec,
         bool_or(p.cdr_key like '%/VoiceMail') over (partition by p.uniqueid) as to_voicemail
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
         when o.to_voicemail then 'voicemail'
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
grant select on public.call_attempts to service_role;
