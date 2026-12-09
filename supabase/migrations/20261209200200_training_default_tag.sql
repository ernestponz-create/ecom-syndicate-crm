-- New leads land in E-commerce training by default (Calendly booking removed 2026-12-09).
-- Done in the database so it works for every intake path (instant form, quiz, short form, the lead-intake function)
-- no matter which version of the function is deployed. A lead gets the tag the moment it first gets a form tag
-- (Filled form / Filled quiz / Filled instant form). Leads that already have a form tag keep their history untouched.
create or replace function public.esy_training_default_tag() returns trigger
language plpgsql security definer set search_path = '' as $$
declare form_ids bigint[]; tid bigint; old_has boolean := false; new_has boolean;
begin
  select array_agg(id) into form_ids from public.tags where name in ('Filled form', 'Filled quiz', 'Filled instant form');
  select id into tid from public.tags where name = 'E-commerce training' limit 1;
  if form_ids is null or tid is null then return new; end if;
  new_has := coalesce(new.tags, '{}') && form_ids;
  if tg_op = 'UPDATE' then old_has := coalesce(old.tags, '{}') && form_ids; end if;
  if new_has and not old_has and not (tid = any (coalesce(new.tags, '{}'))) then
    new.tags := coalesce(new.tags, '{}') || tid;
  end if;
  return new;
end $$;
drop trigger if exists "30_training_default_tag" on public.contacts;
create trigger "30_training_default_tag" before insert or update of tags on public.contacts
  for each row execute function public.esy_training_default_tag();
