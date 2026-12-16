-- Next-step time also comes from the follow-up task (Gavriel, 2026-12-16 4:23 PM ET: Kenny #170 has a next-step task).
-- Current next step of a lead = its latest "Next steps confirmed" call.
-- Its time =
--   1. the due date/time of the follow-up task linked to that call (call_result_next_step_tasks -> tasks), if any;
--   2. otherwise the call result's own next_step_at;
--   3. otherwise, for older results saved before the next-step time existed (e.g. Kenny #170, Dec 14),
--      the due date/time of the lead's earliest open task due after that call.
-- Used by the timeline end box, the Urgent follow-up flag, the contacts list label/filter and the Cadence timing report.

create or replace function public.esy_next_step_status(p_contact_id bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare
  v_id bigint; v_called timestamptz; v_next timestamptz; v_reached boolean; v_urgent boolean := false;
begin
  select r.id, r.called_at,
         coalesce(
           (select t.due_date from public.call_result_next_step_tasks l
              join public.tasks t on t.id = l.task_id
             where l.call_result_id = r.id and t.due_date is not null
             limit 1),
           r.next_step_at,
           (select t.due_date from public.tasks t
             where t.contact_id = r.contact_id and t.done_date is null
               and t.due_date is not null and t.due_date > r.called_at
             order by (t.text ilike 'Next step%') desc, t.due_date asc
             limit 1))
    into v_id, v_called, v_next
    from public.call_results r
   where r.contact_id = p_contact_id and r.result = 'next_steps_confirmed'
   order by r.called_at desc, r.id desc
   limit 1;
  if v_id is null then
    return jsonb_build_object('has_next_steps', false, 'confirmed_at', null, 'next_step_at', null, 'urgent_follow_up', false);
  end if;
  if v_next is not null and now() >= v_next + interval '60 minutes' then
    select exists (
      select 1 from public.call_results c
       where c.contact_id = p_contact_id
         and c.id <> v_id
         and c.result in ('reached', 'next_steps_confirmed')
         and c.called_at >= v_next - interval '15 minutes'
         and c.called_at <= v_next + interval '60 minutes'
    ) into v_reached;
    v_urgent := not v_reached;
  end if;
  return jsonb_build_object('has_next_steps', true, 'confirmed_at', v_called, 'next_step_at', v_next, 'urgent_follow_up', v_urgent);
end $f$;

-- Contacts list view: also expose the resolved current next-step time (for the Cadence timing report).
create or replace view public.contacts_summary with (security_invoker = on) as
 SELECT co.id,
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
    jsonb_path_query_array(co.email_jsonb, '$[*]."email"'::jsonpath)::text AS email_fts,
    jsonb_path_query_array(co.phone_jsonb, '$[*]."number"'::jsonpath)::text AS phone_fts,
    c.name AS company_name,
    count(DISTINCT t.id) FILTER (WHERE t.done_date IS NULL) AS nb_tasks,
    co.lead_source,
    co.readiness,
    co.situation,
    co.timeline,
    co.goal,
    co.phone_invalid,
    co.phone_invalid_reason,
    co.phone_invalid_at,
    ( SELECT w.deadline_at
           FROM lead_call_windows w
          WHERE w.contact_id = co.id AND NOT w.sales_id IS DISTINCT FROM co.sales_id) AS call_deadline_at,
    ( SELECT w.started_at
           FROM lead_call_windows w
          WHERE w.contact_id = co.id AND NOT w.sales_id IS DISTINCT FROM co.sales_id) AS call_window_started_at,
    ( SELECT w.timezone
           FROM lead_call_windows w
          WHERE w.contact_id = co.id AND NOT w.sales_id IS DISTINCT FROM co.sales_id) AS call_window_tz,
    COALESCE((esy_next_step_status(co.id) ->> 'urgent_follow_up'::text)::boolean, false) AS urgent_follow_up,
    (esy_next_step_status(co.id) ->> 'next_step_at'::text)::timestamptz AS current_next_step_at
   FROM contacts co
     LEFT JOIN tasks t ON co.id = t.contact_id
     LEFT JOIN companies c ON co.company_id = c.id
  GROUP BY co.id, c.name;
