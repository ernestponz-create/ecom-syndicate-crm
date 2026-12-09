-- Journey tag function: also keep the two training tags (otherwise a quick note would strip them).
-- Previous definition: crm-training backup add_journey_tag.before.sql
CREATE OR REPLACE FUNCTION public.add_journey_tag(p_contact_id bigint, p_tag_name text)
 RETURNS bigint[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_tag_id bigint;
  v_journey_ids bigint[];
  v_new bigint[];
BEGIN
  IF public.crm_is_locked() THEN RAISE EXCEPTION 'CRM_CLOSED_FOR_SHABBAT' USING ERRCODE = 'P0001'; END IF;
  if p_contact_id is null or p_tag_name is null or btrim(p_tag_name) = '' then
    raise exception 'contact id and tag name are required';
  end if;
  if p_tag_name not in (
    'Arrived on lander',
    'Filled form',
    'Filled quiz',
    'Filled instant form',
    'E-commerce training',
    'Training slot booked',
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
    'E-commerce training',
    'Training slot booked',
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
               when 'E-commerce training' then 4.5
               when 'Training slot booked' then 4.6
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
$function$;
