-- E-commerce training funnel + Calendly removal (2026-12-09, Ernest's decision via Ava). $0, no new services.
-- Group training slots (15-20 seats), breakout rooms with one rep each, per-lead outcomes.
-- Existing leads, meetings and history are untouched. Idempotent.
-- Undo: see crm-training/UNDO.md (drop the four training_* objects, restore email_templates/email_settings from backup).

create table if not exists public.training_slots (
  id bigint generated always as identity primary key,
  title text not null default 'E-commerce training',
  starts_at timestamptz not null,
  timezone text not null default 'America/New_York',
  capacity integer not null default 20 check (capacity between 15 and 20),
  seats_taken integer not null default 0 check (seats_taken >= 0),
  join_link text,
  room_size integer not null default 4 check (room_size between 2 and 10),
  status text not null default 'open' check (status in ('open', 'closed', 'canceled')),
  is_test boolean not null default false,
  notes text,
  created_by bigint references public.sales (id) on delete set null,
  created_at timestamptz not null default now(),
  check (seats_taken <= capacity)
);

create table if not exists public.training_rooms (
  id bigint generated always as identity primary key,
  slot_id bigint not null references public.training_slots (id) on delete cascade,
  room_number integer not null,
  name text not null,
  rep_id bigint references public.sales (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (slot_id, room_number)
);

create table if not exists public.training_enrollments (
  id bigint generated always as identity primary key,
  slot_id bigint not null references public.training_slots (id) on delete cascade,
  contact_id bigint not null references public.contacts (id) on delete cascade,
  room_id bigint references public.training_rooms (id) on delete set null,
  status text not null default 'joined' check (status in ('joined', 'canceled')),
  outcome text check (outcome in ('interested', 'follow_up', 'not_a_fit', 'sold', 'no_show')),
  outcome_notes text,
  outcome_by bigint references public.sales (id) on delete set null,
  outcome_at timestamptz,
  joined_by bigint references public.sales (id) on delete set null,
  joined_at timestamptz not null default now(),
  unique (slot_id, contact_id)
);
create index if not exists training_enrollments_contact_idx on public.training_enrollments (contact_id);
create index if not exists training_enrollments_room_idx on public.training_enrollments (room_id);
create index if not exists training_rooms_rep_idx on public.training_rooms (rep_id);

-- Seats: the slot row is locked, so two joins at once cannot go past the cap.
create or replace function public.training_enforce_capacity() returns trigger
language plpgsql set search_path = '' as $$
declare s public.training_slots; n integer;
begin
  select * into s from public.training_slots where id = new.slot_id for update;
  if new.status = 'joined' and (tg_op = 'INSERT' or old.status <> 'joined') then
    select count(*) into n from public.training_enrollments
      where slot_id = new.slot_id and status = 'joined' and id <> coalesce(new.id, -1);
    if n >= s.capacity then
      raise exception 'slot_full' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

create or replace function public.training_sync_seats() returns trigger
language plpgsql security definer set search_path = '' as $$
declare sid bigint;
begin
  for sid in select distinct x from unnest(array[
    case when tg_op <> 'DELETE' then new.slot_id end,
    case when tg_op <> 'INSERT' then old.slot_id end]) as x where x is not null loop
    update public.training_slots set seats_taken =
      (select count(*) from public.training_enrollments where slot_id = sid and status = 'joined')
      where id = sid;
  end loop;
  return null;
end $$;

drop trigger if exists training_enforce_capacity on public.training_enrollments;
create trigger training_enforce_capacity before insert or update on public.training_enrollments
  for each row execute function public.training_enforce_capacity();
drop trigger if exists training_sync_seats on public.training_enrollments;
create trigger training_sync_seats after insert or update or delete on public.training_enrollments
  for each row execute function public.training_sync_seats();

-- Journey tags (same pattern as Filled instant form / Booked meeting).
insert into public.tags (name, color)
select v.name, v.color from (values
  ('E-commerce training', '#d9ead3'),
  ('Training slot booked', '#b6d7a8')) v(name, color)
where not exists (select 1 from public.tags t where t.name = v.name);

-- Join a slot. Blocks when full and offers the next open slot.
create or replace function public.training_join_slot(p_slot_id bigint, p_contact_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.training_slots; nxt public.training_slots; other record; eid bigint; tid bigint; me bigint := public.current_sales_id();
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into s from public.training_slots where id = p_slot_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'slot_not_found'); end if;
  if s.status <> 'open' or s.starts_at < now() - interval '3 hours' then
    return jsonb_build_object('ok', false, 'error', 'slot_closed');
  end if;
  if exists (select 1 from public.training_enrollments where slot_id = p_slot_id and contact_id = p_contact_id and status = 'joined') then
    return jsonb_build_object('ok', false, 'error', 'already_joined');
  end if;
  select e.slot_id, sl.starts_at into other from public.training_enrollments e join public.training_slots sl on sl.id = e.slot_id
    where e.contact_id = p_contact_id and e.status = 'joined' and sl.starts_at > now() and sl.id <> p_slot_id limit 1;
  if found then
    return jsonb_build_object('ok', false, 'error', 'already_in_other_slot', 'slot_id', other.slot_id, 'starts_at', other.starts_at);
  end if;
  if s.seats_taken >= s.capacity then
    select * into nxt from public.training_slots
      where id <> p_slot_id and status = 'open' and starts_at > now() and seats_taken < capacity
      order by starts_at limit 1;
    return jsonb_build_object('ok', false, 'error', 'slot_full', 'capacity', s.capacity,
      'next_slot_id', nxt.id, 'next_starts_at', nxt.starts_at, 'next_timezone', nxt.timezone);
  end if;
  insert into public.training_enrollments (slot_id, contact_id, joined_by) values (p_slot_id, p_contact_id, me)
    on conflict (slot_id, contact_id) do update set status = 'joined', joined_by = excluded.joined_by, joined_at = now()
    returning id into eid;
  select id into tid from public.tags where name = 'Training slot booked' limit 1;
  if tid is not null then
    update public.contacts set tags = (select array_agg(distinct x) from unnest(coalesce(tags, '{}') || tid) x) where id = p_contact_id;
  end if;
  select seats_taken into s.seats_taken from public.training_slots where id = p_slot_id;
  return jsonb_build_object('ok', true, 'enrollment_id', eid, 'seats_taken', s.seats_taken, 'capacity', s.capacity);
end $$;

create or replace function public.training_leave_slot(p_enrollment_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  update public.training_enrollments set status = 'canceled', room_id = null where id = p_enrollment_id;
  return jsonb_build_object('ok', true);
end $$;

-- Admin: build breakout rooms for a slot. One room per p_room_size joined leads, reps assigned in the order given.
create or replace function public.training_make_rooms(p_slot_id bigint, p_rep_ids bigint[], p_room_size integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.training_slots; size integer; ids bigint[]; total integer; nrooms integer; i integer; rid bigint; rep bigint;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  select * into s from public.training_slots where id = p_slot_id for update;
  if not found then raise exception 'slot not found'; end if;
  size := coalesce(p_room_size, s.room_size);
  if size < 2 or size > 10 then raise exception 'room size must be 2 to 10'; end if;
  if p_room_size is not null then update public.training_slots set room_size = size where id = p_slot_id; end if;
  update public.training_enrollments set room_id = null where slot_id = p_slot_id;
  delete from public.training_rooms where slot_id = p_slot_id;
  select coalesce(array_agg(id order by joined_at, id), '{}') into ids from public.training_enrollments where slot_id = p_slot_id and status = 'joined';
  total := coalesce(array_length(ids, 1), 0);
  if total = 0 then return jsonb_build_object('ok', true, 'rooms', 0); end if;
  nrooms := ceil(total::numeric / size);
  for i in 1..nrooms loop
    rep := case when p_rep_ids is not null and i <= coalesce(array_length(p_rep_ids, 1), 0) then p_rep_ids[i] end;
    insert into public.training_rooms (slot_id, room_number, name, rep_id) values (p_slot_id, i, 'Room ' || i, rep) returning id into rid;
    update public.training_enrollments set room_id = rid where id = any (ids[((i - 1) * size + 1):least(i * size, total)]);
  end loop;
  return jsonb_build_object('ok', true, 'rooms', nrooms, 'leads', total, 'room_size', size);
end $$;

-- The room's rep (or an admin) logs a lead's outcome.
create or replace function public.training_log_outcome(p_enrollment_id bigint, p_outcome text, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.training_enrollments; r public.training_rooms; me bigint := public.current_sales_id();
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if p_outcome is not null and p_outcome not in ('interested', 'follow_up', 'not_a_fit', 'sold', 'no_show') then
    raise exception 'bad outcome';
  end if;
  select * into e from public.training_enrollments where id = p_enrollment_id;
  if not found then raise exception 'not found'; end if;
  select * into r from public.training_rooms where id = e.room_id;
  if not (public.is_admin() or (r.id is not null and r.rep_id = me)) then
    raise exception 'only the rep of this room or an admin can log the outcome';
  end if;
  update public.training_enrollments set outcome = p_outcome, outcome_notes = nullif(trim(coalesce(p_notes, '')), ''),
    outcome_by = me, outcome_at = case when p_outcome is null then null else now() end where id = p_enrollment_id;
  return jsonb_build_object('ok', true);
end $$;

-- Access: every signed-in user can read (like meetings and contacts); admins manage slots and rooms; changes that need rules go through the functions above.
alter table public.training_slots enable row level security;
alter table public.training_rooms enable row level security;
alter table public.training_enrollments enable row level security;
do $$ declare t text; begin
  foreach t in array array['training_slots','training_rooms','training_enrollments'] loop
    execute format('drop policy if exists "%1$s read" on public.%1$s', t);
    execute format('create policy "%1$s read" on public.%1$s for select to authenticated using (true)', t);
    execute format('drop policy if exists "%1$s admin" on public.%1$s', t);
    execute format('create policy "%1$s admin" on public.%1$s for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('drop policy if exists shabbat_lock on public.%I', t);
    execute format('create policy shabbat_lock on public.%I as restrictive for all to anon, authenticated using (not public.crm_is_locked()) with check (not public.crm_is_locked())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke all on function public.training_join_slot(bigint, bigint) from public, anon;
revoke all on function public.training_leave_slot(bigint) from public, anon;
revoke all on function public.training_make_rooms(bigint, bigint[], integer) from public, anon;
revoke all on function public.training_log_outcome(bigint, text, text) from public, anon;
grant execute on function public.training_join_slot(bigint, bigint), public.training_leave_slot(bigint),
  public.training_make_rooms(bigint, bigint[], integer), public.training_log_outcome(bigint, text, text) to authenticated, service_role;

-- Calendly removal: no booking link in templates or settings. Meetings and contacts are kept.
update public.email_settings set booking_link = '' where id = 1;
alter table public.email_settings alter column booking_link set default '';
update public.email_templates set body = replace(body, $t$I'd love to hear what you have in mind. You can pick a time that works for you here:
{{booking_link}}

Or just reply to this email and I'll call you when it suits you.$t$, $t$I'd love to hear what you have in mind.

Just reply to this email and I'll call you when it suits you.$t$) where body like '%{{booking_link}}%';
update public.email_templates set body = replace(body, $t$If it's easier, grab a time on my calendar here and we'll talk then:
{{booking_link}}

$t$, $t$$t$) where body like '%{{booking_link}}%';
update public.email_templates set body = replace(body, $t$If you'd rather pick the time yourself, you can book it here:
{{booking_link}}

$t$, $t$$t$) where body like '%{{booking_link}}%';
update public.email_templates set body = replace(body, $t$The next step is a short call to plan your store. You can book it here:
{{booking_link}}$t$, $t$The next step is a short call to plan your store, and I'll call you for it.$t$) where body like '%{{booking_link}}%';
update public.email_templates set body = replace(body, $t$If the time no longer works, you can pick a new one here:
{{booking_link}}

$t$, $t$$t$) where body like '%{{booking_link}}%';
update public.email_templates set body = replace(body, $t$If you are, you can pick a time to talk here:
{{booking_link}}

Or simply reply to this email.$t$, $t$If you are, simply reply to this email.$t$) where body like '%{{booking_link}}%';
