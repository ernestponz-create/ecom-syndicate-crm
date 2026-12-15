-- Next steps agreed needs a date and time (Gavriel, 2026-12-14: "next steps needs a mandantory dat and time too").
-- Next steps agreed is saved as a call_results row with result 'next_steps_confirmed' (no call_outcomes row),
-- so the agreed next-step date/time is stored on that row, and a follow-up task "Next step with <lead>"
-- due at that time is created for the rep, the same way a Call back outcome with a time creates a call-back task.

alter table public.call_results add column if not exists next_step_at timestamptz;
comment on column public.call_results.next_step_at is
  'Next steps agreed: the date and time agreed for the next step (required by the Log call form since 2026-12-14).';

create table if not exists public.call_result_next_step_tasks (
  call_result_id bigint primary key references public.call_results (id) on delete cascade,
  task_id bigint references public.tasks (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.call_result_next_step_tasks enable row level security;
drop policy if exists "next step task links read" on public.call_result_next_step_tasks;
create policy "next step task links read" on public.call_result_next_step_tasks for select to authenticated using (true);
grant select on public.call_result_next_step_tasks to authenticated;
grant all on public.call_result_next_step_tasks to service_role;

create or replace function public.esy_call_result_next_step_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_task bigint;
begin
  if new.result = 'next_steps_confirmed' and new.next_step_at is not null
     and not exists (select 1 from public.call_result_next_step_tasks l where l.call_result_id = new.id) then
    select btrim(coalesce(first_name, '') || ' ' || coalesce(nullif(last_name, '-'), '')) into v_name
      from public.contacts where id = new.contact_id;
    insert into public.tasks (contact_id, type, text, due_date, sales_id)
    values (new.contact_id, 'call', 'Next step with ' || coalesce(nullif(v_name, ''), 'lead')
            || coalesce(' (' || nullif(btrim(new.note), '') || ')', ''), new.next_step_at, new.sales_id)
    returning id into v_task;
    insert into public.call_result_next_step_tasks (call_result_id, task_id) values (new.id, v_task);
  end if;
  return null;
end;
$$;
revoke all on function public.esy_call_result_next_step_task() from public, anon, authenticated;

drop trigger if exists "30_call_result_next_step_task" on public.call_results;
create trigger "30_call_result_next_step_task"
  after insert or update of result, next_step_at on public.call_results
  for each row execute function public.esy_call_result_next_step_task();
