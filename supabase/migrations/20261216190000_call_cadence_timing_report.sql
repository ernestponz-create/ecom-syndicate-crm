-- Call cadence timing report (admin-only), added 2026-12-16 at Gavriel's request ("add the report to the CRM").
-- Returns the raw rows the report needs in one call, only to CRM admins (sales.administrator),
-- so the page can run the same buildTimeline logic as the lead page.
create or replace function public.call_cadence_timing_data()
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
begin
  if public.crm_is_locked() then raise exception 'CRM_CLOSED_FOR_SHABBAT' using errcode = 'P0001'; end if;
  if not public.is_admin() then raise exception 'admins only'; end if;
  return jsonb_build_object(
    'contacts', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'first_name', c.first_name, 'last_name', c.last_name, 'status', c.status,
        'sales_id', c.sales_id, 'submitted_at', c.submitted_at, 'first_seen', c.first_seen,
        'lead_source', c.lead_source, 'tags', to_jsonb(c.tags), 'phone_invalid', c.phone_invalid) order by c.id), '[]'::jsonb)
      from public.contacts c),
    'calls', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'contact_id', r.contact_id, 'sales_id', r.sales_id, 'result', r.result, 'called_at', r.called_at)
        order by r.contact_id, r.called_at), '[]'::jsonb)
      from public.call_results r),
    'outcomes', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'contact_id', o.contact_id, 'outcome', o.outcome, 'meeting_at', o.meeting_at, 'created_at', o.created_at)), '[]'::jsonb)
      from public.call_outcomes o),
    'meetings', (select coalesce(jsonb_agg(jsonb_build_object(
        'contact_id', m.contact_id, 'status', m.status, 'start_time', m.start_time, 'created_at', m.created_at)), '[]'::jsonb)
      from public.meetings m),
    'tags', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name)), '[]'::jsonb) from public.tags t),
    'sales', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'first_name', s.first_name, 'last_name', s.last_name)), '[]'::jsonb) from public.sales s)
  );
end
$function$;

revoke all on function public.call_cadence_timing_data() from public;
revoke all on function public.call_cadence_timing_data() from anon;
grant execute on function public.call_cadence_timing_data() to authenticated;
