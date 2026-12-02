-- Unassigned new leads + claim (2026-12-02, Gavriel's decision via Ava). $0.
--  * New website / Meta / quiz leads land with sales_id NULL ("Unassigned").
--  * Every rep (not admins, not disabled) gets the in-app bell + their own push for them.
--  * claim_lead(contact_id): atomic "Assign to me"; first wins, the second gets a clear answer.
--  * lead_claims: who claimed / was assigned / lost the race, and when (Call check page).
--  * adopt_orphan_records no longer hands unassigned leads to every NEW sales user.
--  * activity_log: works for signed-in users again (it threw "permission denied for table
--    contacts" since the 30 Nov column-level grants) and gets a lead_claim entry.
-- No new columns on contacts, so no column-grant change is needed. New tables get explicit
-- grants + RLS below. (Lead labels were started and then cancelled the same day; they were rolled
-- back live by crm-lead-fixes/rollback-labels-20261202.sql and are not part of this file.) Idempotent. Backup: crm-lead-fixes/backup-20261202-b/.

-- 1. A new sales user must NOT adopt the unassigned pool (it did: every NULL -> the new user).
create or replace function public.adopt_orphan_records()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only the very first user (the admin who signs up on an empty CRM) adopts orphans.
  if (select count(*) from public.sales) > 1 then
    return new;
  end if;
  update public.contacts set sales_id = new.id where sales_id is null;
  update public.contact_notes set sales_id = new.id where sales_id is null;
  update public.tasks set sales_id = new.id where sales_id is null;
  return new;
end;
$$;
revoke all on function public.adopt_orphan_records() from public, anon, authenticated;

-- 2. notices: new kind for the unassigned pool
alter table public.lead_notifications drop constraint if exists lead_notifications_kind_check;
alter table public.lead_notifications
  add constraint lead_notifications_kind_check
  check (kind in ('new_lead', 'assigned', 'unassigned'));

-- 3. claim log (read by everyone signed in; written only by the trigger / claim_lead)
create table if not exists public.lead_claims (
  id bigint generated always as identity primary key,
  contact_id bigint not null references public.contacts (id) on delete cascade,
  sales_id bigint references public.sales (id) on delete set null,       -- who owns the lead after this event
  actor_sales_id bigint references public.sales (id) on delete set null, -- who pressed the button
  outcome text not null check (outcome in ('claimed', 'assigned', 'lost_race')),
  lead_age_seconds integer,
  at timestamptz not null default now()
);
create index if not exists lead_claims_contact_idx on public.lead_claims (contact_id, at desc);
create index if not exists lead_claims_at_idx on public.lead_claims (at desc);
alter table public.lead_claims enable row level security;
drop policy if exists "lead_claims read" on public.lead_claims;
create policy "lead_claims read" on public.lead_claims for select to authenticated using (true);
revoke all on public.lead_claims from anon, authenticated;
grant select on public.lead_claims to authenticated;
grant all on public.lead_claims to service_role;

create or replace view public.lead_claims_app with (security_invoker = on) as
select
  lc.id, lc.contact_id, lc.sales_id, lc.actor_sales_id, lc.outcome, lc.lead_age_seconds, lc.at,
  btrim(coalesce(c.first_name, '') || ' ' || coalesce(nullif(c.last_name, '-'), '')) as contact_name,
  btrim(coalesce(o.first_name, '') || ' ' || coalesce(o.last_name, '')) as owner_name,
  btrim(coalesce(a.first_name, '') || ' ' || coalesce(a.last_name, '')) as actor_name
from public.lead_claims lc
left join public.contacts c on c.id = lc.contact_id
left join public.sales o on o.id = lc.sales_id
left join public.sales a on a.id = lc.actor_sales_id;
revoke all on public.lead_claims_app from anon;
grant select on public.lead_claims_app to authenticated, service_role;

-- 4. trigger: new unassigned lead -> every rep; unassigned -> owned = close the others' notices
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
  v_actor bigint;
  v_users jsonb;
begin
  begin
    select decrypted_secret into v_secret
      from vault.decrypted_secrets where name = 'push_webhook_secret' limit 1;

    -- A) brand-new lead with nobody assigned: alert every active rep
    if tg_op = 'INSERT' and new.sales_id is null then
      insert into public.lead_notifications (sales_id, contact_id, kind)
        select s.id, new.id, 'unassigned'
          from public.sales s
         where not s.administrator and not coalesce(s.disabled, false)
           and s.user_id is not null and s.user_id is distinct from auth.uid();
      select coalesce(jsonb_agg(s.user_id), '[]'::jsonb) into v_users
        from public.sales s
       where not s.administrator and not coalesce(s.disabled, false)
         and s.user_id is not null and s.user_id is distinct from auth.uid();
      if v_secret is not null and jsonb_array_length(v_users) > 0 then
        perform net.http_post(
          url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/push-new-lead',
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
          body := jsonb_build_object(
            'count', 1, 'kind', 'unassigned', 'target_user_ids', v_users,
            'leads', jsonb_build_array(jsonb_build_object(
              'id', new.id, 'first_name', new.first_name, 'last_name', new.last_name,
              'email_jsonb', new.email_jsonb, 'phone_jsonb', new.phone_jsonb))),
          timeout_milliseconds := 5000);
      end if;
      return null;
    end if;

    if new.sales_id is null then
      return null;
    end if;
    if tg_op = 'UPDATE' and old.sales_id is not distinct from new.sales_id then
      return null;
    end if;

    -- B) unassigned -> owned (claim, or an admin / colleague assigning it)
    if tg_op = 'UPDATE' and old.sales_id is null then
      v_actor := public.current_sales_id();
      update public.lead_notifications set read_at = now()
       where contact_id = new.id and kind = 'unassigned' and read_at is null;
      update public.tasks set sales_id = new.sales_id
       where contact_id = new.id and sales_id is null and done_date is null;
      insert into public.lead_claims (contact_id, sales_id, actor_sales_id, outcome, lead_age_seconds)
        values (new.id, new.sales_id, v_actor,
                case when v_actor is not distinct from new.sales_id then 'claimed' else 'assigned' end,
                greatest(0, extract(epoch from now() - coalesce(new.submitted_at, new.first_seen))::int));
    end if;

    -- C) the new owner (reps only, never admins, not when assigning to yourself)
    select id, user_id, administrator, disabled into v_rep
      from public.sales where id = new.sales_id;
    if v_rep.id is null or v_rep.administrator or v_rep.disabled then
      return null;
    end if;
    if v_rep.user_id is not distinct from auth.uid() then
      return null;
    end if;
    v_kind := case when tg_op = 'INSERT' then 'new_lead' else 'assigned' end;
    insert into public.lead_notifications (sales_id, contact_id, kind)
      values (v_rep.id, new.id, v_kind);
    if v_secret is not null and v_rep.user_id is not null then
      perform net.http_post(
        url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/push-new-lead',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
        body := jsonb_build_object(
          'count', 1, 'kind', v_kind, 'target_user_ids', jsonb_build_array(v_rep.user_id),
          'leads', jsonb_build_array(jsonb_build_object(
            'id', new.id, 'first_name', new.first_name, 'last_name', new.last_name,
            'email_jsonb', new.email_jsonb, 'phone_jsonb', new.phone_jsonb))),
        timeout_milliseconds := 5000);
    end if;
  exception when others then
    raise warning 'esy_notify_assigned_rep failed: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.esy_notify_assigned_rep() from public, anon, authenticated;

-- 5. claim_lead: atomic "Assign to me". The UPDATE ... WHERE sales_id IS NULL takes the row
-- lock: with two reps at once the second waits, re-checks, finds it taken and gets ok=false.
create or replace function public.claim_lead(p_contact_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me bigint := public.current_sales_id();
  v_id bigint;
  v_owner bigint;
  v_owner_name text;
  v_at timestamptz;
begin
  if v_me is null or exists (select 1 from public.sales where id = v_me and disabled) then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;

  update public.contacts set sales_id = v_me
   where id = p_contact_id and sales_id is null
  returning id into v_id;
  if v_id is not null then
    return jsonb_build_object('ok', true, 'contact_id', v_id);
  end if;

  select c.sales_id into v_owner from public.contacts c where c.id = p_contact_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_owner = v_me then
    return jsonb_build_object('ok', false, 'reason', 'already_yours');
  end if;
  select btrim(first_name || ' ' || coalesce(last_name, '')) into v_owner_name
    from public.sales where id = v_owner;
  select max(at) into v_at from public.lead_claims
   where contact_id = p_contact_id and outcome in ('claimed', 'assigned');
  insert into public.lead_claims (contact_id, sales_id, actor_sales_id, outcome)
    values (p_contact_id, v_owner, v_me, 'lost_race');
  return jsonb_build_object('ok', false, 'reason', 'already_claimed',
                            'owner_id', v_owner, 'owner_name', v_owner_name, 'claimed_at', v_at);
end;
$$;
revoke all on function public.claim_lead(bigint) from public, anon;
grant execute on function public.claim_lead(bigint) to authenticated, service_role;

-- 6. activity_log: safe contact JSON (only columns reps may read) + the claim entry (appended column)
create or replace view public.activity_log with (security_invoker = on) as
 SELECT (('company.'::text || c.id) || '.created'::text) AS id,
    'company.created'::text AS type,
    c.created_at AS date,
    c.id AS company_id,
    c.sales_id,
    to_json(c.*) AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim
   FROM companies c
UNION ALL
 SELECT (('contact.'::text || co.id) || '.created'::text) AS id,
    'contact.created'::text AS type,
    co.first_seen AS date,
    co.company_id,
    co.sales_id,
    NULL::json AS company,
    (select row_to_json(x) from (select co.id, co.first_name, co.last_name, co.gender, co.title,
        co.background, co.avatar, co.first_seen, co.last_seen, co.has_newsletter, co.status, co.tags,
        co.company_id, co.sales_id, co.linkedin_url, co.email_jsonb, co.phone_jsonb, co.lead_source,
        co.readiness, co.situation, co.timeline, co.goal, co.submitted_at) x) AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim
   FROM contacts co
UNION ALL
 SELECT (('contactNote.'::text || cn.id) || '.created'::text) AS id,
    'contactNote.created'::text AS type,
    cn.date,
    co.company_id,
    cn.sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    to_json(cn.*) AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim
   FROM (contact_notes cn
     LEFT JOIN contacts co ON ((co.id = cn.contact_id)))
UNION ALL
 SELECT (('deal.'::text || d.id) || '.created'::text) AS id,
    'deal.created'::text AS type,
    d.created_at AS date,
    d.company_id,
    d.sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    to_json(d.*) AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim
   FROM deals d
UNION ALL
 SELECT (('dealNote.'::text || dn.id) || '.created'::text) AS id,
    'dealNote.created'::text AS type,
    dn.date,
    d.company_id,
    dn.sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    to_json(dn.*) AS deal_note,
    NULL::json AS lead_claim
   FROM (deal_notes dn
     LEFT JOIN deals d ON ((d.id = dn.deal_id)))
UNION ALL
 SELECT (('leadClaim.'::text || lc.id) || '.created'::text) AS id,
    'leadClaim.created'::text AS type,
    lc.at AS date,
    co.company_id,
    lc.actor_sales_id AS sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    json_build_object('id', lc.id, 'contact_id', lc.contact_id, 'outcome', lc.outcome,
      'owner_id', lc.sales_id, 'actor_id', lc.actor_sales_id,
      'contact_name', btrim(coalesce(co.first_name, '') || ' ' || coalesce(nullif(co.last_name, '-'), ''))) AS lead_claim
   FROM lead_claims lc
   LEFT JOIN contacts co ON co.id = lc.contact_id;
