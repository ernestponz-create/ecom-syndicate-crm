-- Hide ad tracking from everyone except CRM admins.
-- 2026-11-30, Ava. Requested by Gavriel 23:11 IST.
--
-- Ad fields stay on public.contacts so lead-intake, calendly-webhook, and other
-- service-role edge functions keep reading and writing them as before.
-- Authenticated (non-service) roles lose column privileges on those fields.
-- Admins read them through contact_ad_tracking / contact_attribution, which
-- run as the view owner and return rows only when public.is_admin() is true.

-- 1. contacts_summary (the contacts list/show API) no longer includes UTM columns.
drop view if exists public.contacts_summary;
create view public.contacts_summary
  with (security_invoker = on) as
select
    co.id,
    co.first_name,
    co.last_name,
    co.gender,
    co.title,
    co.background,
    co.avatar,
    co.first_seen,
    co.last_seen,
    co.has_newsletter,
    co.status,
    co.tags,
    co.company_id,
    co.sales_id,
    co.linkedin_url,
    co.email_jsonb,
    co.phone_jsonb,
    (jsonb_path_query_array(co.email_jsonb, '$[*]."email"'))::text as email_fts,
    (jsonb_path_query_array(co.phone_jsonb, '$[*]."number"'))::text as phone_fts,
    c.name as company_name,
    count(distinct t.id) filter (where t.done_date is null) as nb_tasks,
    co.lead_source,
    co.readiness,
    co.situation,
    co.timeline,
    co.goal
from public.contacts co
    left join public.tasks t on co.id = t.contact_id
    left join public.companies c on co.company_id = c.id
group by co.id, c.name;

grant all on table public.contacts_summary to anon;
grant all on table public.contacts_summary to authenticated;
grant all on table public.contacts_summary to service_role;

-- 2. Admin-only view of ad tracking columns on a contact.
create or replace view public.contact_ad_tracking
  with (security_invoker = off) as
select
  c.id,
  c.utm_source,
  c.utm_medium,
  c.utm_campaign,
  c.utm_content,
  c.utm_term,
  c.first_touch,
  c.last_touch,
  c.meta_lead_id,
  c.fbc,
  c.fbp
from public.contacts c
where public.is_admin();

comment on view public.contact_ad_tracking is
  'Ad tracking fields for a contact. Returns rows only for sales with administrator = true.';

grant select on public.contact_ad_tracking to authenticated;
grant select on public.contact_ad_tracking to service_role;

-- 3. Same restriction for the flat attribution report view.
drop view if exists public.contact_attribution;
create view public.contact_attribution
  with (security_invoker = off) as
select
  c.id as contact_id,
  c.first_name, c.last_name, c.lead_source, c.submitted_at, c.first_seen,
  c.first_touch->>'channel'       as ft_channel,
  c.first_touch->>'at'            as ft_at,
  c.first_touch->>'campaign_id'   as ft_campaign_id,
  c.first_touch->>'campaign_name' as ft_campaign_name,
  c.first_touch->>'adset_id'      as ft_adset_id,
  c.first_touch->>'adset_name'    as ft_adset_name,
  c.first_touch->>'ad_id'         as ft_ad_id,
  c.first_touch->>'ad_name'       as ft_ad_name,
  c.first_touch->>'form_id'       as ft_form_id,
  c.first_touch->>'form_name'     as ft_form_name,
  c.first_touch->>'page'          as ft_page,
  c.first_touch->>'utm_source'    as ft_utm_source,
  c.first_touch->>'utm_medium'    as ft_utm_medium,
  c.first_touch->>'utm_campaign'  as ft_utm_campaign,
  c.first_touch->>'utm_content'   as ft_utm_content,
  c.first_touch->>'utm_term'      as ft_utm_term,
  c.first_touch->>'fbclid'        as ft_fbclid,
  c.meta_lead_id, c.fbc, c.fbp,
  c.last_touch->>'channel'        as lt_channel,
  c.last_touch->>'at'             as lt_at,
  c.last_touch->>'campaign_name'  as lt_campaign_name,
  c.last_touch->>'ad_name'        as lt_ad_name,
  c.last_touch->>'utm_source'     as lt_utm_source,
  c.last_touch->>'utm_medium'     as lt_utm_medium,
  c.last_touch->>'utm_campaign'   as lt_utm_campaign,
  c.last_touch->>'utm_content'    as lt_utm_content
from public.contacts c
where public.is_admin();

grant select on public.contact_attribution to authenticated;
grant select on public.contact_attribution to service_role;

-- 4. Related ad tables: readable only by admins. service_role still has ALL
--    and bypasses RLS, so edge functions are unchanged.
drop policy if exists "read lead_touches" on public.lead_touches;
create policy "read lead_touches" on public.lead_touches
  for select to authenticated using (public.is_admin());

drop policy if exists "read meta_ad_lookup" on public.meta_ad_lookup;
create policy "read meta_ad_lookup" on public.meta_ad_lookup
  for select to authenticated using (public.is_admin());

drop policy if exists "read capi_events" on public.capi_events;
create policy "read capi_events" on public.capi_events
  for select to authenticated using (public.is_admin());

-- 5. Column privileges. A table-level GRANT SELECT covers every column,
--    and "GRANT SELECT, INSERT, UPDATE (cols)" is parsed as table-level
--    SELECT plus column-level INSERT/UPDATE. So we revoke table grants,
--    then grant each privilege with its own column list. DELETE stays
--    table-level (it does not expose column values). service_role keeps ALL.
revoke all on table public.contacts from public, anon, authenticated;

grant select (  id, first_name, last_name, gender, title, background, avatar,
  first_seen, last_seen, has_newsletter, status, tags, company_id,
  sales_id, linkedin_url, email_jsonb, phone_jsonb, lead_source,
  readiness, situation, timeline, goal, submitted_at) on public.contacts to anon, authenticated;
grant insert (  id, first_name, last_name, gender, title, background, avatar,
  first_seen, last_seen, has_newsletter, status, tags, company_id,
  sales_id, linkedin_url, email_jsonb, phone_jsonb, lead_source,
  readiness, situation, timeline, goal, submitted_at) on public.contacts to anon, authenticated;
grant update (  id, first_name, last_name, gender, title, background, avatar,
  first_seen, last_seen, has_newsletter, status, tags, company_id,
  sales_id, linkedin_url, email_jsonb, phone_jsonb, lead_source,
  readiness, situation, timeline, goal, submitted_at) on public.contacts to anon, authenticated;
grant delete on public.contacts to anon, authenticated;

-- 6. Writable app view without ad columns. PostgREST requires table-level
--    grants and rejects SELECT * when some columns are revoked, so create,
--    update, and delete go through this view instead of public.contacts.
create or replace view public.contacts_app
  with (security_invoker = on) as
select
  id, first_name, last_name, gender, title, background, avatar,
  first_seen, last_seen, has_newsletter, status, tags, company_id,
  sales_id, linkedin_url, email_jsonb, phone_jsonb, lead_source,
  readiness, situation, timeline, goal, submitted_at
from public.contacts;

comment on view public.contacts_app is
  'App-facing contacts rows without ad tracking columns. Writable by authenticated users. Edge functions keep using public.contacts.';

grant select, insert, update, delete on public.contacts_app to anon, authenticated, service_role;
