-- Call data is admin-only (Gavriel approved 2026-12-16: "yes close").
-- Before: any signed-in rep could read every row of public.call_results through the REST API
-- (policy "call_results read" USING true), plus the link table call_result_next_step_tasks.
-- After:
--   * admins (sales.administrator, via is_admin()) read every call result, as before;
--   * a rep reads only call results on leads currently assigned to them, plus call results
--     they logged themselves (the rep screens need these: contact call panel + call timeline,
--     Calls due, Next touch, the pending-outcome box, and reusing/updating their own
--     "Reached" row when logging an outcome);
--   * call_result_next_step_tasks (call result -> follow-up task links) is admin-only.
-- Insert / update / delete policies, the restrictive Shabbat lock and all call_results
-- triggers are unchanged. No frontend change.

drop policy if exists "call_results read" on public.call_results;
create policy "call_results read" on public.call_results
  for select to authenticated
  using (
    (select public.is_admin())
    or sales_id = (select public.current_sales_id())
    or exists (
      select 1 from public.contacts c
      where c.id = call_results.contact_id
        and c.sales_id = (select public.current_sales_id())
    )
  );

drop policy if exists "next step task links read" on public.call_result_next_step_tasks;
create policy "next step task links read" on public.call_result_next_step_tasks
  for select to authenticated
  using ((select public.is_admin()));
