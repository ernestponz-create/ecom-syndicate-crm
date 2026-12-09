-- Calling rules for form-filled leads (Dec 9 2026). Requested by Gavriel (voice call, from the call cadence research).
-- One row of plain text that every signed-in user can read and only admins can edit. The lead page shows it
-- (front end: ContactCallingRules) on leads that came from a form (Meta lead form or website form).
create table if not exists public.calling_rules (
  id integer primary key default 1 check (id = 1),
  title text not null,
  body text not null,           -- one rule per line; a line starting with "- " is a sub-point of the rule above
  updated_at timestamptz not null default now()
);
alter table public.calling_rules enable row level security;
drop policy if exists "calling_rules read" on public.calling_rules;
create policy "calling_rules read" on public.calling_rules for select to authenticated using (true);
drop policy if exists "calling_rules admin" on public.calling_rules;
create policy "calling_rules admin" on public.calling_rules for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.calling_rules from anon, authenticated;
grant select, update on public.calling_rules to authenticated;
grant all on public.calling_rules to service_role;
drop policy if exists shabbat_lock on public.calling_rules;
create policy shabbat_lock on public.calling_rules as restrictive for all to anon, authenticated using (not public.crm_is_locked()) with check (not public.crm_is_locked());

insert into public.calling_rules (id, title, body) values (1, 'Calling rules: leads who filled in a form', $rules$1. Call within 5 minutes of the form fill.
2. Make 6 call attempts over 2 weeks. Suggested schedule:
- Day 0: first call, within 5 minutes
- Day 0: second call, 4 or more hours later
- Day 1
- Day 7
- Day 9 or 10
- Day 13 or 14
- After the 6th attempt, stop calling and move the lead to email follow-up.
3. No more than 3 calls to the same lead in one week, at least 4 hours apart. Call only between 8 AM and 8 PM in the lead's local time. (The legal limit is 9 PM, but some states stop at 8 PM and cap calls at 3 per 24 hours.)
4. Leave a voicemail on the first two calls only. No voicemail on later calls.
5. Texting is an optional extra on top of the calls. Only text a lead who agreed to texting on the form.$rules$)
on conflict (id) do update set title = excluded.title, body = excluded.body, updated_at = now();
