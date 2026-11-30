-- Replace ad-source tags with accumulating user-journey tags.
-- 2026-12-01, approved by Gavriel (01:04–01:10 IST).
--
-- Tags (funnel order):
--   Arrived on lander, Filled form, Filled quiz, Filled instant form,
--   Booked meeting, Meeting completed, Closed won, Canceled
--
-- Meta instant-form leads never visit the lander, so they get
-- "Filled instant form" only (never "Arrived on lander").
-- Website quiz/form leads get "Arrived on lander" plus "Filled quiz"
-- or "Filled form". A contact keeps a tag for every step it took.
-- Ad source stays in contact_ad_tracking (admin-only), not in tags.
-- Deals are not created, moved, or backfilled.

create unique index if not exists tags_name_key on public.tags (name);

insert into public.tags (name, color)
select v.name, v.color
  from (values
    ('Arrived on lander', '#cfe2f3'),
    ('Filled form', '#ffe599'),
    ('Filled quiz', '#b4a7d6'),
    ('Filled instant form', '#f9cb9c'),
    ('Booked meeting', '#a4c2f4'),
    ('Meeting completed', '#76a5af'),
    ('Closed won', '#93c47d'),
    ('Canceled', '#e06666')
  ) as v(name, color)
 where not exists (select 1 from public.tags t where t.name = v.name);

update public.tags t
   set color = v.color
  from (values
    ('Arrived on lander', '#cfe2f3'),
    ('Filled form', '#ffe599'),
    ('Filled quiz', '#b4a7d6'),
    ('Filled instant form', '#f9cb9c'),
    ('Booked meeting', '#a4c2f4'),
    ('Meeting completed', '#76a5af'),
    ('Closed won', '#93c47d'),
    ('Canceled', '#e06666')
  ) as v(name, color)
 where t.name = v.name;

create or replace function public.add_journey_tag(p_contact_id bigint, p_tag_name text)
returns bigint[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tag_id bigint;
  v_journey_ids bigint[];
  v_new bigint[];
begin
  if p_contact_id is null or p_tag_name is null or btrim(p_tag_name) = '' then
    raise exception 'contact id and tag name are required';
  end if;
  if p_tag_name not in (
    'Arrived on lander',
    'Filled form',
    'Filled quiz',
    'Filled instant form',
    'Booked meeting',
    'Meeting completed',
    'Closed won',
    'Canceled'
  ) then
    raise exception 'unknown journey tag: %', p_tag_name;
  end if;

  select id into v_tag_id from public.tags where name = p_tag_name;
  if v_tag_id is null then
    raise exception 'journey tag missing from tags table: %', p_tag_name;
  end if;

  select coalesce(array_agg(id), '{}')
    into v_journey_ids
    from public.tags
   where name in (
     'Arrived on lander',
     'Filled form',
     'Filled quiz',
     'Filled instant form',
     'Booked meeting',
     'Meeting completed',
     'Closed won',
     'Canceled'
   );

  select coalesce(array_agg(x.id order by x.ord), '{}')
    into v_new
    from (
      select distinct t.id,
             case t.name
               when 'Arrived on lander' then 1
               when 'Filled form' then 2
               when 'Filled quiz' then 3
               when 'Filled instant form' then 4
               when 'Booked meeting' then 5
               when 'Meeting completed' then 6
               when 'Closed won' then 7
               when 'Canceled' then 8
               else 99
             end as ord
        from public.tags t
       where t.id = v_tag_id
          or (
            t.id = any (v_journey_ids)
            and t.id = any (
              coalesce(
                (select c.tags from public.contacts c where c.id = p_contact_id),
                '{}'::bigint[]
              )
            )
          )
    ) x;

  update public.contacts
     set tags = v_new
   where id = p_contact_id;

  if not found then
    raise exception 'contact not found: %', p_contact_id;
  end if;

  return v_new;
end;
$$;

revoke all on function public.add_journey_tag(bigint, text) from public, anon;
grant execute on function public.add_journey_tag(bigint, text) to authenticated, service_role;

create or replace function public.esy_journey_tag_from_note()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  first_line text;
  tag_name text;
begin
  if new.contact_id is null or new.text is null then
    return new;
  end if;
  first_line := btrim(split_part(new.text, E'\n', 1));
  if first_line = 'Booked a call or meeting'
     or first_line like 'Booked a call or meeting %'
     or first_line like 'Booked a call or meeting.%'
     or first_line = 'Calendly call booked'
     or first_line like 'Calendly call booked %'
     or first_line like 'Calendly call booked.%' then
    tag_name := 'Booked meeting';
  elsif first_line = 'Meeting completed'
     or first_line like 'Meeting completed %'
     or first_line like 'Meeting completed.%' then
    tag_name := 'Meeting completed';
  elsif first_line = 'Sale / Closed won'
     or first_line like 'Sale / Closed won %'
     or first_line like 'Sale / Closed won.%' then
    tag_name := 'Closed won';
  elsif first_line = 'Calendly call CANCELED'
     or first_line like 'Calendly call CANCELED %' then
    -- Reschedules ("Calendly call RESCHEDULED") are not cancellations.
    tag_name := 'Canceled';
  else
    return new;
  end if;
  begin
    perform public.add_journey_tag(new.contact_id, tag_name);
  exception when others then
    raise warning 'esy_journey_tag_from_note failed: %', sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.esy_journey_tag_from_note() from public, anon, authenticated;
drop trigger if exists "90_journey_tag_from_note" on public.contact_notes;
create trigger "90_journey_tag_from_note"
  after insert or update of text on public.contact_notes
  for each row execute function public.esy_journey_tag_from_note();

-- Backfill current stage history. Does not touch deals.
-- Instant form: lead_source meta-instant-form / meta-volume, or notes that
-- say Meta instant form / Page: meta-*. Never "Arrived on lander".
-- Quiz: lead_source ~ ^quiz or existing Quiz tag (and not instant).
-- Website form: a landing-page submission that is not quiz and not instant.
with classified as (
  select
    c.id,
    (
      coalesce(c.lead_source, '') in ('meta-instant-form', 'meta-volume')
      or coalesce(c.lead_source, '') like 'meta-%'
      or exists (
        select 1 from public.contact_notes n
         where n.contact_id = c.id
           and (
             n.text ilike '%Situation: Meta volume instant form%'
             or n.text ilike '%Page: meta-volume%'
             or n.text ilike '%Page: meta-instant-form%'
             or n.text ilike '%Source: Meta instant form%'
           )
      )
      or coalesce(c.background, '') ilike '%Meta instant form%'
    ) as is_instant,
    (
      coalesce(c.lead_source, '') ~ '^quiz'
      or exists (select 1 from public.tags t where t.id = any (c.tags) and t.name = 'Quiz')
    ) as is_quiz,
    (
      exists (
        select 1 from public.contact_notes n
         where n.contact_id = c.id
           and n.text like 'Landing page form submission%'
      )
      or exists (select 1 from public.tags t where t.id = any (c.tags) and t.name = 'Landing page / Meta ads')
    ) as has_form_submission,
    (
      exists (select 1 from public.tags t where t.id = any (c.tags) and t.name = 'Calendly booking')
      or coalesce(c.background, '') ilike 'Booked a call via Calendly.%'
      or exists (
        select 1 from public.contact_notes n
         where n.contact_id = c.id
           and (
             n.text like 'Calendly call booked%'
             or n.text like 'Booked a call or meeting%'
           )
      )
    ) as booked,
    exists (
      select 1 from public.contact_notes n
       where n.contact_id = c.id
         and n.text like 'Meeting completed%'
    ) as meeting_done,
    exists (
      select 1 from public.contact_notes n
       where n.contact_id = c.id
         and n.text like 'Sale / Closed won%'
    ) as closed_won,
    exists (
      select 1 from public.contact_notes n
       where n.contact_id = c.id
         and n.text like 'Calendly call CANCELED%'
    ) as canceled
  from public.contacts c
),
wanted as (
  select
    id,
    array_remove(array[
      case when (has_form_submission or is_quiz) and not is_instant
        then 'Arrived on lander' end,
      case when has_form_submission and not is_instant and not is_quiz
        then 'Filled form' end,
      case when is_quiz and not is_instant
        then 'Filled quiz' end,
      case when is_instant
        then 'Filled instant form' end,
      case when booked then 'Booked meeting' end,
      case when meeting_done then 'Meeting completed' end,
      case when closed_won then 'Closed won' end,
      case when canceled then 'Canceled' end
    ], null) as names
  from classified
)
update public.contacts c
   set tags = coalesce((
     select array_agg(t.id order by
       case t.name
         when 'Arrived on lander' then 1
         when 'Filled form' then 2
         when 'Filled quiz' then 3
         when 'Filled instant form' then 4
         when 'Booked meeting' then 5
         when 'Meeting completed' then 6
         when 'Closed won' then 7
         when 'Canceled' then 8
         else 99
       end
     )
     from public.tags t
     where t.name = any (w.names)
   ), '{}'::bigint[])
  from wanted w
 where c.id = w.id;

-- Remove every non-journey tag from the tag list (ad-source tags and anything else).
delete from public.tags
 where name not in (
   'Arrived on lander',
   'Filled form',
   'Filled quiz',
   'Filled instant form',
   'Booked meeting',
   'Meeting completed',
   'Closed won',
   'Canceled'
 );
