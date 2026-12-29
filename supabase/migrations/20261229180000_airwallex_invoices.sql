-- Client invoices (Airwallex Billing). Off until the Airwallex secrets are set.
-- A contract is one billing period. The first invoice locks the admin price
-- onto that contract. Later price changes apply only to a new contract.
-- Open + paid on the open contract cannot exceed the locked total.
-- Writes go through the edge functions (service role). Signed-in users can read.

create table if not exists public.invoice_settings (
  id integer primary key default 1 check (id = 1),
  max_total_cents integer not null default 1000000 check (max_total_cents >= 1),
  updated_at timestamptz not null default now(),
  updated_by_sales_id bigint references public.sales(id) on delete set null
);
insert into public.invoice_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.invoice_settings_history (
  id bigint generated always as identity primary key,
  old_cents integer not null,
  new_cents integer not null,
  changed_by_sales_id bigint references public.sales(id) on delete set null,
  changed_at timestamptz not null default now()
);

create table if not exists public.invoice_contracts (
  id bigint generated always as identity primary key,
  contact_id bigint not null references public.contacts(id) on delete cascade,
  locked_total_cents integer not null check (locked_total_cents >= 1),
  status text not null default 'open' check (status in ('open', 'settled', 'released')),
  started_by_sales_id bigint references public.sales(id) on delete set null,
  started_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index if not exists invoice_contracts_one_open_per_contact
  on public.invoice_contracts (contact_id) where status = 'open';
create index if not exists invoice_contracts_contact_idx
  on public.invoice_contracts (contact_id, started_at desc);

create table if not exists public.invoice_contract_cap_history (
  id bigint generated always as identity primary key,
  contract_id bigint not null references public.invoice_contracts(id) on delete cascade,
  contact_id bigint not null,
  old_cents integer not null,
  new_cents integer not null,
  changed_by_sales_id bigint references public.sales(id) on delete set null,
  changed_at timestamptz not null default now()
);

create table if not exists public.invoices (
  id bigint generated always as identity primary key,
  contract_id bigint not null references public.invoice_contracts(id),
  contact_id bigint not null references public.contacts(id) on delete cascade,
  amount_cents integer not null check (amount_cents >= 1),
  currency text not null default 'USD' check (currency = 'USD'),
  description text not null,
  status text not null default 'sending'
    check (status in ('sending', 'sent', 'paid', 'void', 'failed')),
  sent_by_sales_id bigint references public.sales(id) on delete set null,
  recipient_name text,
  recipient_email text,
  idempotency_key text not null unique,
  airwallex_invoice_id text unique,
  airwallex_customer_id text,
  hosted_url text,
  invoice_number text,
  email_status text,
  error text,
  paid_at timestamptz,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists invoices_contact_idx on public.invoices (contact_id, created_at desc);
create index if not exists invoices_contract_idx on public.invoices (contract_id);
-- One in-flight send per contact, so a double click cannot open two invoices.
create unique index if not exists invoices_one_sending_per_contact
  on public.invoices (contact_id) where status = 'sending';

create table if not exists public.invoice_events (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references public.invoices(id) on delete cascade,
  contract_id bigint not null,
  contact_id bigint,
  event text not null check (event in ('sent', 'paid', 'void', 'failed')),
  actor_sales_id bigint,
  detail text,
  dedupe_key text unique,
  at timestamptz not null default now()
);
create index if not exists invoice_events_contact_idx on public.invoice_events (contact_id, at);

create table if not exists public.invoice_webhook_events (
  event_id text primary key,
  received_at timestamptz not null default now()
);

create table if not exists public.airwallex_customers (
  contact_id bigint primary key references public.contacts(id) on delete cascade,
  billing_customer_id text not null unique,
  email text,
  updated_at timestamptz not null default now()
);

alter table public.invoice_settings enable row level security;
alter table public.invoice_settings_history enable row level security;
alter table public.invoice_contracts enable row level security;
alter table public.invoice_contract_cap_history enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_events enable row level security;
alter table public.invoice_webhook_events enable row level security;
alter table public.airwallex_customers enable row level security;

drop policy if exists "invoice_settings read" on public.invoice_settings;
create policy "invoice_settings read" on public.invoice_settings for select to authenticated using (true);
drop policy if exists "invoice_settings_history read" on public.invoice_settings_history;
create policy "invoice_settings_history read" on public.invoice_settings_history for select to authenticated using (true);
drop policy if exists "invoice_contracts read" on public.invoice_contracts;
create policy "invoice_contracts read" on public.invoice_contracts for select to authenticated using (true);
drop policy if exists "invoice_contract_cap_history read" on public.invoice_contract_cap_history;
create policy "invoice_contract_cap_history read" on public.invoice_contract_cap_history for select to authenticated using (true);
drop policy if exists "invoices read" on public.invoices;
create policy "invoices read" on public.invoices for select to authenticated using (true);
drop policy if exists "invoice_events read" on public.invoice_events;
create policy "invoice_events read" on public.invoice_events for select to authenticated using (true);

revoke all on public.invoice_settings, public.invoice_settings_history,
  public.invoice_contracts, public.invoice_contract_cap_history,
  public.invoices, public.invoice_events, public.invoice_webhook_events,
  public.airwallex_customers from anon, authenticated;
grant select on public.invoice_settings, public.invoice_settings_history,
  public.invoice_contracts, public.invoice_contract_cap_history,
  public.invoices, public.invoice_events to authenticated;
grant all on public.invoice_settings, public.invoice_settings_history,
  public.invoice_contracts, public.invoice_contract_cap_history,
  public.invoices, public.invoice_events, public.invoice_webhook_events,
  public.airwallex_customers to service_role;

do $$ declare t text; begin
  foreach t in array array[
    'invoice_settings','invoice_settings_history','invoice_contracts',
    'invoice_contract_cap_history','invoices','invoice_events',
    'invoice_webhook_events','airwallex_customers'
  ] loop
    execute format('drop policy if exists shabbat_lock on public.%I', t);
    execute format(
      'create policy shabbat_lock on public.%I as restrictive for all to anon, authenticated using (not public.crm_is_locked()) with check (not public.crm_is_locked())',
      t
    );
  end loop;
end $$;

-- Refresh a contract after an invoice changes. Paid in full -> settled.
-- Nothing paid and nothing open -> released, so the next invoice uses the current price.
create or replace function public.invoice_refresh_contract(p_contract_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_locked integer;
  v_status text;
  v_paid integer;
  v_open integer;
begin
  select locked_total_cents, status into v_locked, v_status
    from public.invoice_contracts where id = p_contract_id for update;
  if v_status is distinct from 'open' then return; end if;
  select
    coalesce(sum(amount_cents) filter (where status = 'paid'), 0),
    coalesce(sum(amount_cents) filter (where status in ('sending', 'sent')), 0)
    into v_paid, v_open
    from public.invoices where contract_id = p_contract_id;
  if v_paid >= v_locked and v_open = 0 then
    update public.invoice_contracts
      set status = 'settled', closed_at = now()
      where id = p_contract_id;
  elsif v_paid = 0 and v_open = 0
    and exists (select 1 from public.invoices where contract_id = p_contract_id) then
    update public.invoice_contracts
      set status = 'released', closed_at = now()
      where id = p_contract_id;
  end if;
end;
$$;

-- Reserve an invoice under the contact lock. Returns the new invoice id.
create or replace function public.invoice_reserve(
  p_contact_id bigint,
  p_amount_cents integer,
  p_idempotency_key text,
  p_sales_id bigint,
  p_name text,
  p_email text,
  p_start_new_contract boolean
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing bigint;
  v_contract public.invoice_contracts%rowtype;
  v_latest public.invoice_contracts%rowtype;
  v_price integer;
  v_committed integer;
  v_id bigint;
begin
  if public.crm_is_locked() then
    raise exception 'CRM_CLOSED_FOR_SHABBAT' using errcode = 'P0001';
  end if;
  if p_amount_cents is null or p_amount_cents < 1 then
    raise exception 'BAD_AMOUNT' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(p_contact_id);

  select id into v_existing from public.invoices where idempotency_key = p_idempotency_key;
  if v_existing is not null then return v_existing; end if;

  select * into v_contract from public.invoice_contracts
    where contact_id = p_contact_id and status = 'open' for update;

  if v_contract.id is null then
    select * into v_latest from public.invoice_contracts
      where contact_id = p_contact_id order by id desc limit 1;
    if v_latest.status = 'settled' and not coalesce(p_start_new_contract, false) then
      raise exception 'NEEDS_NEW_CONTRACT' using errcode = 'P0001';
    end if;
    select max_total_cents into v_price from public.invoice_settings where id = 1;
    insert into public.invoice_contracts (contact_id, locked_total_cents, started_by_sales_id)
      values (p_contact_id, v_price, p_sales_id)
      returning * into v_contract;
  elsif coalesce(p_start_new_contract, false) then
    raise exception 'CONTRACT_STILL_OPEN' using errcode = 'P0001';
  end if;

  select coalesce(sum(amount_cents), 0) into v_committed
    from public.invoices
    where contract_id = v_contract.id and status in ('sending', 'sent', 'paid');
  if v_committed + p_amount_cents > v_contract.locked_total_cents then
    raise exception 'EXCEEDS_CAP' using errcode = 'P0001';
  end if;

  insert into public.invoices (
    contract_id, contact_id, amount_cents, description, status,
    sent_by_sales_id, recipient_name, recipient_email, idempotency_key
  ) values (
    v_contract.id, p_contact_id, p_amount_cents,
    'The Ecom Syndicate managed ecommerce, annual retainer',
    'sending', p_sales_id, p_name, p_email, p_idempotency_key
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.invoice_set_price(p_new_cents integer, p_sales_id bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old integer;
  v_admin boolean;
begin
  select administrator into v_admin from public.sales where id = p_sales_id and not coalesce(disabled, false);
  if v_admin is not true then
    raise exception 'ADMIN_ONLY' using errcode = 'P0001';
  end if;
  if p_new_cents is null or p_new_cents < 1 then
    raise exception 'BAD_AMOUNT' using errcode = 'P0001';
  end if;
  select max_total_cents into v_old from public.invoice_settings where id = 1 for update;
  if v_old = p_new_cents then return v_old; end if;
  update public.invoice_settings
    set max_total_cents = p_new_cents, updated_at = now(), updated_by_sales_id = p_sales_id
    where id = 1;
  insert into public.invoice_settings_history (old_cents, new_cents, changed_by_sales_id)
    values (v_old, p_new_cents, p_sales_id);
  return p_new_cents;
end;
$$;

create or replace function public.invoice_override_cap(
  p_contact_id bigint,
  p_new_cents integer,
  p_sales_id bigint
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin boolean;
  v_contract public.invoice_contracts%rowtype;
  v_committed integer;
begin
  select administrator into v_admin from public.sales where id = p_sales_id and not coalesce(disabled, false);
  if v_admin is not true then
    raise exception 'ADMIN_ONLY' using errcode = 'P0001';
  end if;
  if p_new_cents is null or p_new_cents < 1 then
    raise exception 'BAD_AMOUNT' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(p_contact_id);
  select * into v_contract from public.invoice_contracts
    where contact_id = p_contact_id and status = 'open' for update;
  if v_contract.id is null then
    raise exception 'NO_OPEN_CONTRACT' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount_cents), 0) into v_committed
    from public.invoices
    where contract_id = v_contract.id and status in ('sending', 'sent', 'paid');
  if p_new_cents < v_committed then
    raise exception 'BELOW_COMMITTED' using errcode = 'P0001';
  end if;
  if p_new_cents = v_contract.locked_total_cents then
    return v_contract.locked_total_cents;
  end if;
  update public.invoice_contracts set locked_total_cents = p_new_cents where id = v_contract.id;
  insert into public.invoice_contract_cap_history
    (contract_id, contact_id, old_cents, new_cents, changed_by_sales_id)
    values (v_contract.id, p_contact_id, v_contract.locked_total_cents, p_new_cents, p_sales_id);
  perform public.invoice_refresh_contract(v_contract.id);
  return p_new_cents;
end;
$$;

-- Contact merge runs as the signed-in user, who cannot update these tables.
-- This definer function moves invoice rows before the loser contact is deleted.
-- invoices.contract_id does not cascade, so contracts must be reassigned first
-- or the contact delete fails.
create or replace function public.invoice_merge_contacts(p_loser bigint, p_winner bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_winner_open bigint;
  v_loser_open bigint;
begin
  if p_loser is null or p_winner is null or p_loser = p_winner then
    raise exception 'BAD_MERGE' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(least(p_loser, p_winner));
  perform pg_advisory_xact_lock(greatest(p_loser, p_winner));

  -- One in-flight send per contact.
  if exists (select 1 from public.invoices where contact_id = p_winner and status = 'sending') then
    update public.invoices
      set status = 'failed', error = 'Contact merged while the invoice was sending', updated_at = now()
      where contact_id = p_loser and status = 'sending';
  end if;

  select id into v_winner_open from public.invoice_contracts
    where contact_id = p_winner and status = 'open';
  select id into v_loser_open from public.invoice_contracts
    where contact_id = p_loser and status = 'open';

  if v_winner_open is not null and v_loser_open is not null then
    update public.invoices set contract_id = v_winner_open where contract_id = v_loser_open;
    update public.invoice_events set contract_id = v_winner_open where contract_id = v_loser_open;
    update public.invoice_contracts
      set status = 'released', closed_at = now(), contact_id = p_winner
      where id = v_loser_open;
  end if;

  update public.invoice_contracts set contact_id = p_winner where contact_id = p_loser;
  update public.invoices set contact_id = p_winner where contact_id = p_loser;
  update public.invoice_events set contact_id = p_winner where contact_id = p_loser;
  update public.invoice_contract_cap_history set contact_id = p_winner where contact_id = p_loser;

  if exists (select 1 from public.airwallex_customers where contact_id = p_winner) then
    delete from public.airwallex_customers where contact_id = p_loser;
  else
    update public.airwallex_customers set contact_id = p_winner where contact_id = p_loser;
  end if;
end;
$$;

revoke all on function public.invoice_refresh_contract(bigint) from public, anon, authenticated;
revoke all on function public.invoice_reserve(bigint, integer, text, bigint, text, text, boolean) from public, anon, authenticated;
revoke all on function public.invoice_set_price(integer, bigint) from public, anon, authenticated;
revoke all on function public.invoice_override_cap(bigint, integer, bigint) from public, anon, authenticated;
revoke all on function public.invoice_merge_contacts(bigint, bigint) from public, anon, authenticated;
grant execute on function public.invoice_refresh_contract(bigint) to service_role;
grant execute on function public.invoice_reserve(bigint, integer, text, bigint, text, text, boolean) to service_role;
grant execute on function public.invoice_set_price(integer, bigint) to service_role;
grant execute on function public.invoice_override_cap(bigint, integer, bigint) to service_role;
grant execute on function public.invoice_merge_contacts(bigint, bigint) to service_role, authenticated;

-- Activity log: sent and paid invoice events. Keep the Shabbat wrapper.
create or replace view public.activity_log as
select * from (
 SELECT ('company.'::text || c.id) || '.created'::text AS id,
    'company.created'::text AS type,
    c.created_at AS date,
    c.id AS company_id,
    c.sales_id,
    to_json(c.*) AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim,
    NULL::json AS contract,
    NULL::json AS invoice
   FROM companies c
UNION ALL
 SELECT ('contact.'::text || co.id) || '.created'::text AS id,
    'contact.created'::text AS type,
    co.first_seen AS date,
    co.company_id,
    co.sales_id,
    NULL::json AS company,
    ( SELECT row_to_json(x.*) AS row_to_json
           FROM ( SELECT co.id,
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
                    co.lead_source,
                    co.readiness,
                    co.situation,
                    co.timeline,
                    co.goal,
                    co.submitted_at) x) AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim,
    NULL::json AS contract,
    NULL::json AS invoice
   FROM contacts co
UNION ALL
 SELECT ('contactNote.'::text || cn.id) || '.created'::text AS id,
    'contactNote.created'::text AS type,
    cn.date,
    co.company_id,
    cn.sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    to_json(cn.*) AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim,
    NULL::json AS contract,
    NULL::json AS invoice
   FROM contact_notes cn
     LEFT JOIN contacts co ON co.id = cn.contact_id
UNION ALL
 SELECT ('deal.'::text || d.id) || '.created'::text AS id,
    'deal.created'::text AS type,
    d.created_at AS date,
    d.company_id,
    d.sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    to_json(d.*) AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim,
    NULL::json AS contract,
    NULL::json AS invoice
   FROM deals d
UNION ALL
 SELECT ('dealNote.'::text || dn.id) || '.created'::text AS id,
    'dealNote.created'::text AS type,
    dn.date,
    d.company_id,
    dn.sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    to_json(dn.*) AS deal_note,
    NULL::json AS lead_claim,
    NULL::json AS contract,
    NULL::json AS invoice
   FROM deal_notes dn
     LEFT JOIN deals d ON d.id = dn.deal_id
UNION ALL
 SELECT ('leadClaim.'::text || lc.id) || '.created'::text AS id,
    'leadClaim.created'::text AS type,
    lc.at AS date,
    co.company_id,
    lc.actor_sales_id AS sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    json_build_object('id', lc.id, 'contact_id', lc.contact_id, 'outcome', lc.outcome, 'owner_id', lc.sales_id, 'actor_id', lc.actor_sales_id, 'contact_name', btrim((COALESCE(co.first_name, ''::text) || ' '::text) || COALESCE(NULLIF(co.last_name, '-'::text), ''::text))) AS lead_claim,
    NULL::json AS contract,
    NULL::json AS invoice
   FROM lead_claims lc
     LEFT JOIN contacts co ON co.id = lc.contact_id
UNION ALL
 SELECT ('contract.'::text || ce.id) || '.event'::text AS id,
    'contract.event'::text AS type,
    ce.at AS date,
    co.company_id,
    COALESCE(ce.actor_sales_id, cs.sent_by_sales_id) AS sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim,
    json_build_object('id', ce.id, 'contract_id', ce.contract_id, 'contact_id', ce.contact_id, 'event', ce.event, 'detail', ce.detail, 'contact_name', COALESCE(NULLIF(cs.lead_name, ''::text), btrim((COALESCE(co.first_name, ''::text) || ' '::text) || COALESCE(NULLIF(co.last_name, '-'::text), ''::text)))) AS contract,
    NULL::json AS invoice
   FROM contract_events ce
     JOIN contract_submissions cs ON cs.id = ce.contract_id
     LEFT JOIN contacts co ON co.id = ce.contact_id
UNION ALL
 SELECT ('invoice.'::text || ie.id) || '.event'::text AS id,
    'invoice.event'::text AS type,
    ie.at AS date,
    co.company_id,
    COALESCE(ie.actor_sales_id, inv.sent_by_sales_id) AS sales_id,
    NULL::json AS company,
    NULL::json AS contact,
    NULL::json AS deal,
    NULL::json AS contact_note,
    NULL::json AS deal_note,
    NULL::json AS lead_claim,
    NULL::json AS contract,
    json_build_object(
      'id', ie.id,
      'invoice_id', ie.invoice_id,
      'contact_id', ie.contact_id,
      'event', ie.event,
      'amount_cents', inv.amount_cents,
      'contact_name', COALESCE(NULLIF(inv.recipient_name, ''::text), btrim((COALESCE(co.first_name, ''::text) || ' '::text) || COALESCE(NULLIF(co.last_name, '-'::text), ''::text)))
    ) AS invoice
   FROM invoice_events ie
     JOIN invoices inv ON inv.id = ie.invoice_id
     LEFT JOIN contacts co ON co.id = ie.contact_id
   WHERE ie.event in ('sent', 'paid')
) shabbat_guard where not public.crm_is_locked();
