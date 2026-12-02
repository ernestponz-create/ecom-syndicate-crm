-- Read-only views for the BI dashboard labels (Gavriel, 2 Dec 2026):
-- labels are computed on the dashboard from call records and CRM tags.
-- jarvis_ro already reads tag names on jarvis_leads_recent, so no tags view is added.
--
-- These views are intentionally NOT security_invoker (same as jarvis_leads_recent).
-- jarvis_ro has no grants or RLS policies on the base tables, so an invoker view
-- would return 0 rows or "permission denied". The views run as the owner (postgres)
-- and expose only the listed columns. Default privileges would grant ALL to
-- anon / authenticated / service_role on a new view — those are revoked below.
-- Idempotent. Backup: crm-lead-fixes/backup-20261202-d/.

-- contact id + normalized phone(s) only. No names, emails, or other contact fields.
-- phone_key uses esy_phone_key (10-digit North American, otherwise digits only).
create or replace view public.dash_contact_phones as
select distinct
  c.id as contact_id,
  public.esy_phone_key(e.value ->> 'number') as phone_key
from public.contacts c
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(c.phone_jsonb) = 'array' then c.phone_jsonb else '[]'::jsonb end
) e(value)
where public.esy_phone_key(e.value ->> 'number') is not null;

comment on view public.dash_contact_phones is
  'Dashboard read-only: contact id and normalized phone key. No other contact PII.';

-- call results: no phone, no note. extension comes from the logging rep's sales_extensions row
-- (the Team account has no extension, so those rows have extension NULL).
-- called_at is the time of the call; created_at is when the row was saved.
create or replace view public.dash_call_results as
select
  cr.id,
  cr.contact_id,
  cr.result,
  cr.created_at,
  cr.called_at,
  se.extension
from public.call_results cr
left join public.sales_extensions se on se.sales_id = cr.sales_id;

comment on view public.dash_call_results is
  'Dashboard read-only: call result, created_at, called_at, and the logging rep''s extension. No phone or note.';

-- tasks: the tasks table has no created_at column, so none is exposed.
-- text is omitted (may contain PII).
create or replace view public.dash_tasks as
select
  t.id,
  t.contact_id,
  t.due_date,
  t.done_date
from public.tasks t;

comment on view public.dash_tasks is
  'Dashboard read-only: contact id, due date, done date. tasks has no created_at; text is omitted.';

revoke all on public.dash_contact_phones from public, anon, authenticated, service_role;
revoke all on public.dash_call_results from public, anon, authenticated, service_role;
revoke all on public.dash_tasks from public, anon, authenticated, service_role;

grant select on public.dash_contact_phones to jarvis_ro;
grant select on public.dash_call_results to jarvis_ro;
grant select on public.dash_tasks to jarvis_ro;
