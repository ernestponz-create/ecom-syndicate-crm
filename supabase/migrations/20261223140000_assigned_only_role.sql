-- Assigned Only role: sales.assigned_only users cannot see unassigned leads
-- (contacts.sales_id IS NULL) anywhere in the CRM.
--
-- Design:
--   * Keep sales.administrator (boolean) for backward compatibility.
--   * Add sales.assigned_only boolean NOT NULL DEFAULT false.
--   * Existing users stay Standard Sales (assigned_only = false): no access change.
--   * Admin wins over Assigned Only (is_assigned_only() is false for admins).
--   * Enforce with RESTRICTIVE RLS (extra PERMISSIVE would OR with using(true)).
--   * Child tables that can leak lead data get matching restrictive policies.
--   * claim_lead and unassigned push notifications also respect the role.
--   * Drop the legacy broadcast push trigger; esy_notify_assigned_rep already
--     sends targeted unassigned alerts (and will exclude assigned_only users).

-- 1. Column + helpers ---------------------------------------------------------

alter table public.sales
  add column if not exists assigned_only boolean not null default false;

comment on column public.sales.assigned_only is
  'When true (and not administrator), this user cannot see or claim unassigned leads (sales_id IS NULL).';

-- Admins never count as assigned-only for permission checks.
create or replace function public.is_assigned_only()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.sales
     where user_id = auth.uid()
       and assigned_only = true
       and administrator = false
  );
$$;

revoke all on function public.is_assigned_only() from public;
grant execute on function public.is_assigned_only() to anon, authenticated, service_role;

-- True when the contact currently has an owner. SECURITY DEFINER so policies
-- can evaluate ownership even when the row would otherwise be hidden by RLS.
create or replace function public.contact_is_assigned(p_contact_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.contacts c
     where c.id = p_contact_id
       and c.sales_id is not null
  );
$$;

revoke all on function public.contact_is_assigned(bigint) from public;
grant execute on function public.contact_is_assigned(bigint) to authenticated, service_role;

-- 2. Restrictive RLS on contacts ---------------------------------------------

drop policy if exists assigned_only_contacts on public.contacts;
create policy assigned_only_contacts on public.contacts
  as restrictive
  for all
  to authenticated
  using (sales_id is not null or not public.is_assigned_only())
  with check (sales_id is not null or not public.is_assigned_only());

-- 3. Child / related tables that can expose unassigned lead data -------------

drop policy if exists assigned_only_contact_notes on public.contact_notes;
create policy assigned_only_contact_notes on public.contact_notes
  as restrictive for all to authenticated
  using (not public.is_assigned_only() or public.contact_is_assigned(contact_id))
  with check (not public.is_assigned_only() or public.contact_is_assigned(contact_id));

drop policy if exists assigned_only_tasks on public.tasks;
create policy assigned_only_tasks on public.tasks
  as restrictive for all to authenticated
  using (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  )
  with check (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  );

drop policy if exists assigned_only_meetings on public.meetings;
create policy assigned_only_meetings on public.meetings
  as restrictive for all to authenticated
  using (not public.is_assigned_only() or public.contact_is_assigned(contact_id))
  with check (not public.is_assigned_only() or public.contact_is_assigned(contact_id));

drop policy if exists assigned_only_lead_claims on public.lead_claims;
create policy assigned_only_lead_claims on public.lead_claims
  as restrictive for all to authenticated
  using (not public.is_assigned_only() or public.contact_is_assigned(contact_id))
  with check (not public.is_assigned_only() or public.contact_is_assigned(contact_id));

drop policy if exists assigned_only_lead_claim_blocks on public.lead_claim_blocks;
create policy assigned_only_lead_claim_blocks on public.lead_claim_blocks
  as restrictive for all to authenticated
  using (not public.is_assigned_only() or public.contact_is_assigned(contact_id))
  with check (not public.is_assigned_only() or public.contact_is_assigned(contact_id));

drop policy if exists assigned_only_lead_call_windows on public.lead_call_windows;
create policy assigned_only_lead_call_windows on public.lead_call_windows
  as restrictive for all to authenticated
  using (not public.is_assigned_only() or public.contact_is_assigned(contact_id))
  with check (not public.is_assigned_only() or public.contact_is_assigned(contact_id));

drop policy if exists assigned_only_lead_notifications on public.lead_notifications;
create policy assigned_only_lead_notifications on public.lead_notifications
  as restrictive for all to authenticated
  using (not public.is_assigned_only() or public.contact_is_assigned(contact_id))
  with check (not public.is_assigned_only() or public.contact_is_assigned(contact_id));

drop policy if exists assigned_only_call_results on public.call_results;
create policy assigned_only_call_results on public.call_results
  as restrictive for all to authenticated
  using (not public.is_assigned_only() or public.contact_is_assigned(contact_id))
  with check (not public.is_assigned_only() or public.contact_is_assigned(contact_id));

drop policy if exists assigned_only_emails_sent on public.emails_sent;
create policy assigned_only_emails_sent on public.emails_sent
  as restrictive for all to authenticated
  using (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  )
  with check (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  );

drop policy if exists assigned_only_email_replies on public.email_replies;
create policy assigned_only_email_replies on public.email_replies
  as restrictive for all to authenticated
  using (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  )
  with check (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  );

drop policy if exists assigned_only_contract_submissions on public.contract_submissions;
create policy assigned_only_contract_submissions on public.contract_submissions
  as restrictive for all to authenticated
  using (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  )
  with check (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  );

drop policy if exists assigned_only_contract_events on public.contract_events;
create policy assigned_only_contract_events on public.contract_events
  as restrictive for all to authenticated
  using (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  )
  with check (
    not public.is_assigned_only()
    or contact_id is null
    or public.contact_is_assigned(contact_id)
  );

-- Companies / deals: unassigned-lead companies are created with sales_id NULL.
drop policy if exists assigned_only_companies on public.companies;
create policy assigned_only_companies on public.companies
  as restrictive
  for all
  to authenticated
  using (sales_id is not null or not public.is_assigned_only())
  with check (sales_id is not null or not public.is_assigned_only());

drop policy if exists assigned_only_deals on public.deals;
create policy assigned_only_deals on public.deals
  as restrictive
  for all
  to authenticated
  using (sales_id is not null or not public.is_assigned_only())
  with check (sales_id is not null or not public.is_assigned_only());

-- 4. Owner-run views: follow contacts RLS via security_invoker ---------------
-- activity_log / meetings_app lost security_invoker when later migrations
-- recreated them. Restore invoker mode so assigned_only (and contacts RLS)
-- apply. Existing Shabbat wrappers stay in the view definitions.

alter view public.meetings_app set (security_invoker = true);
alter view public.activity_log set (security_invoker = true);

-- 5. claim_lead: Assigned Only cannot claim unassigned leads -----------------
-- Keep the Shabbat guard that was injected into the live function.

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
  if public.crm_is_locked() then
    raise exception 'CRM_CLOSED_FOR_SHABBAT' using errcode = 'P0001';
  end if;
  if v_me is null
     or exists (select 1 from public.sales where id = v_me and disabled)
     or public.is_assigned_only() then
    return jsonb_build_object('ok', false, 'reason', 'not_allowed');
  end if;
  if exists (
       select 1 from public.lead_claim_blocks b
        where b.contact_id = p_contact_id and b.sales_id = v_me
     ) then
    return jsonb_build_object('ok', false, 'reason', 'blocked');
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

-- 6. Unassigned notifications: skip assigned_only (and admins / disabled) ----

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

    -- A) brand-new lead with nobody assigned: alert every active Standard Sales rep
    if tg_op = 'INSERT' and new.sales_id is null then
      insert into public.lead_notifications (sales_id, contact_id, kind)
        select s.id, new.id, 'unassigned'
          from public.sales s
         where not s.administrator
           and not coalesce(s.assigned_only, false)
           and not coalesce(s.disabled, false)
           and s.user_id is not null and s.user_id is distinct from auth.uid();
      select coalesce(jsonb_agg(s.user_id), '[]'::jsonb) into v_users
        from public.sales s
       where not s.administrator
         and not coalesce(s.assigned_only, false)
         and not coalesce(s.disabled, false)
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
    -- Assigned Only users still get "assigned to you" notices for leads they own.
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

-- Legacy broadcast push (no target list) leaked unassigned leads to every
-- subscription, including admins and Assigned Only. Targeted alerts come from
-- esy_notify_assigned_rep above.
drop trigger if exists "90_push_new_leads" on public.contacts;
