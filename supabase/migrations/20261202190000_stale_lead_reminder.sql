-- Day-14 follow-up reminder (approved by Gavriel 11:43 AM ET, 2 Dec 2026).
-- A lead a rep owns (or claimed) with no REP activity for 14 days -> one bell notice (+ the rep's own push)
-- for that rep only. Never admins. Skips: unassigned, invalid-number, won/live/lost deal leads.
-- One notice per lead per quiet stretch; any new rep activity (or a new assignment) restarts the 14 days.
-- Rep activity = call results the rep logged, notes the rep wrote, tasks the rep completed, PBX calls
-- between the rep's extension and the lead's number (either direction), and the moment of claim/assignment.
-- (tasks has no created_at column, so a task only counts once it is completed.)
-- Idempotent. No new columns on contacts => no column-grant change. Runs daily via pg_cron.

alter table public.lead_notifications drop constraint if exists lead_notifications_kind_check;
alter table public.lead_notifications
  add constraint lead_notifications_kind_check
  check (kind in ('new_lead', 'assigned', 'unassigned', 'stale'));

create or replace function public.esy_stale_lead_check(
  p_contact_ids bigint[] default null,   -- limit to these leads (testing)
  p_dry boolean default false,           -- true = only report, write nothing
  p_send_push boolean default true,
  p_days integer default 14
)
returns table (contact_id bigint, sales_id bigint, last_activity timestamptz, notified boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_rep record;
begin
  create temp table _esy_stale on commit drop as
  with base as (
    select c.id, c.sales_id as owner, s.user_id as owner_user,
      greatest(
        c.first_seen,
        (select max(lc.at) from public.lead_claims lc
          where lc.contact_id = c.id and lc.sales_id = c.sales_id and lc.outcome in ('claimed', 'assigned')),
        (select max(n.created_at) from public.lead_notifications n
          where n.contact_id = c.id and n.sales_id = c.sales_id and n.kind = 'assigned'),
        (select max(r.called_at) from public.call_results r
          where r.contact_id = c.id and r.sales_id = c.sales_id),
        (select max(cn.date) from public.contact_notes cn
          where cn.contact_id = c.id and cn.sales_id = c.sales_id),
        (select max(t.done_date) from public.tasks t
          where t.contact_id = c.id and t.sales_id = c.sales_id),
        (select max(p.started_at)
           from public.pbx_calls p
           join public.sales_extensions se on se.extension = p.extension and se.sales_id = c.sales_id
           join public.contact_phone_keys k on k.contact_id = c.id
            and (k.phone_key = p.dst_key or k.phone_key = public.esy_phone_key(p.src)))
      ) as last_act
    from public.contacts c
    join public.sales s on s.id = c.sales_id
    where c.sales_id is not null
      and not s.administrator
      and not coalesce(s.disabled, false)
      and s.user_id is not null
      and not coalesce(c.phone_invalid, false)
      and not exists (select 1 from public.deals d
                       where d.stage in ('won', 'live', 'lost') and c.id = any (d.contact_ids))
      and (p_contact_ids is null or c.id = any (p_contact_ids))
  )
  select b.id as contact_id, b.owner as sales_id, b.owner_user, b.last_act
    from base b
   where b.last_act <= now() - make_interval(days => p_days)
     and not exists (select 1 from public.lead_notifications n
                      where n.contact_id = b.id and n.sales_id = b.owner and n.kind = 'stale'
                        and n.created_at >= b.last_act);

  if p_dry then
    return query select t.contact_id, t.sales_id, t.last_act, false from _esy_stale t order by t.contact_id;
    return;
  end if;

  insert into public.lead_notifications (sales_id, contact_id, kind)
    select t.sales_id, t.contact_id, 'stale' from _esy_stale t;

  if p_send_push then
    begin
      select decrypted_secret into v_secret
        from vault.decrypted_secrets where name = 'push_webhook_secret' limit 1;
      if v_secret is not null then
        for v_rep in
          select t.sales_id, t.owner_user, count(*) as n,
                 (select jsonb_agg(jsonb_build_object('id', x.id, 'first_name', x.first_name, 'last_name', x.last_name,
                                                       'email_jsonb', x.email_jsonb, 'phone_jsonb', x.phone_jsonb))
                    from (select c2.* from public.contacts c2
                           where c2.id in (select t2.contact_id from _esy_stale t2 where t2.sales_id = t.sales_id)
                           order by c2.id limit 3) x) as leads
            from _esy_stale t group by t.sales_id, t.owner_user
        loop
          perform net.http_post(
            url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/push-new-lead',
            headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
            body := jsonb_build_object('count', v_rep.n, 'kind', 'stale',
                                       'target_user_ids', jsonb_build_array(v_rep.owner_user),
                                       'leads', v_rep.leads),
            timeout_milliseconds := 5000);
        end loop;
      end if;
    exception when others then
      raise warning 'esy_stale_lead_check push failed: %', sqlerrm;
    end;
  end if;

  return query select t.contact_id, t.sales_id, t.last_act, true from _esy_stale t order by t.contact_id;
end;
$$;

revoke all on function public.esy_stale_lead_check(bigint[], boolean, boolean, integer) from public, anon, authenticated;
grant execute on function public.esy_stale_lead_check(bigint[], boolean, boolean, integer) to service_role;

-- Daily at 13:00 UTC (8 AM EST / 9 AM EDT).
select cron.unschedule(jobid) from cron.job where jobname = 'esy-stale-lead-reminder';
select cron.schedule('esy-stale-lead-reminder', '0 13 * * *', $cron$select public.esy_stale_lead_check()$cron$);
