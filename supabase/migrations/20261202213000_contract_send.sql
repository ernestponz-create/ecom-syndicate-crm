-- "Send contract" (DocuSeal e-signature) for a lead, 2 Dec 2026.
-- Switched OFF by default (contract_settings.enabled = false). Nothing here touches public.contacts
-- (no new column, so no column-grant change): contract state lives in its own tables.
--   contract_settings     one row: on/off flag, DocuSeal template id, signing order, default terms (service role writes)
--   contract_submissions  one row per contract sent to a lead; one ACTIVE contract per lead (partial unique index)
--   contract_events       what happened and when (sent / Gavriel signed / lead signed / completed / declined / expired)
--   storage bucket 'contracts' (private): signed PDF + audit log copies, written by the webhook function only
-- Written only by the Edge Functions docuseal-send and docuseal-webhook (service role). Signed-in CRM users can read.

create table if not exists public.contract_settings (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default false,
  docuseal_base_url text not null default 'https://sign.ecomsyndicatehq.com',
  template_id bigint,
  provider_name text not null default 'Gavriel Ponz',
  provider_email text not null default 'ernestponz@gmail.com',
  signing_order text not null default 'provider_first' check (signing_order in ('provider_first', 'lead_first')),
  plan_name text not null default 'Done-for-you ecommerce retainer',
  fee_text text not null default '$10,000 per year',
  term_text text not null default 'One (1) year from the effective date',
  expire_days integer not null default 14 check (expire_days between 1 and 60),
  updated_at timestamptz not null default now()
);
insert into public.contract_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.contract_submissions (
  id bigint generated always as identity primary key,
  contact_id bigint references public.contacts(id) on delete set null,
  lead_name text,
  lead_email text,
  docuseal_submission_id bigint unique,
  docuseal_template_id bigint,
  status text not null default 'sending'
    check (status in ('sending','sent','provider_signed','lead_signed','completed','declined','expired','failed')),
  sent_by_sales_id bigint references public.sales(id) on delete set null,
  signing_order text,
  terms jsonb not null default '{}'::jsonb,
  submission_url text,
  provider_signed_at timestamptz,
  lead_signed_at timestamptz,
  completed_at timestamptz,
  declined_at timestamptz,
  decline_reason text,
  signed_pdf_path text,
  audit_pdf_path text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists contract_submissions_contact_idx on public.contract_submissions (contact_id, created_at desc);
-- One contract in progress per lead, enforced by the database (a double click cannot create two).
create unique index if not exists contract_submissions_one_active_per_lead
  on public.contract_submissions (contact_id)
  where status in ('sending','sent','provider_signed','lead_signed');

create table if not exists public.contract_events (
  id bigint generated always as identity primary key,
  contract_id bigint not null references public.contract_submissions(id) on delete cascade,
  contact_id bigint,
  event text not null check (event in ('sent','provider_signed','lead_signed','completed','declined','expired','failed')),
  actor_sales_id bigint,
  detail text,
  dedupe_key text unique,
  at timestamptz not null default now()
);
create index if not exists contract_events_contract_idx on public.contract_events (contract_id, at);

alter table public.contract_settings enable row level security;
alter table public.contract_submissions enable row level security;
alter table public.contract_events enable row level security;

drop policy if exists "contract_settings read" on public.contract_settings;
create policy "contract_settings read" on public.contract_settings for select to authenticated using (true);
drop policy if exists "contract_submissions read" on public.contract_submissions;
create policy "contract_submissions read" on public.contract_submissions for select to authenticated using (true);
drop policy if exists "contract_events read" on public.contract_events;
create policy "contract_events read" on public.contract_events for select to authenticated using (true);

-- Whole-table grants only (never column-level grants: the list pages select *).
revoke all on public.contract_settings, public.contract_submissions, public.contract_events from anon, authenticated;
grant select on public.contract_settings, public.contract_submissions, public.contract_events to authenticated;
grant all on public.contract_settings, public.contract_submissions, public.contract_events to service_role;
revoke all on sequence public.contract_submissions_id_seq, public.contract_events_id_seq from anon, authenticated;
grant usage, select on sequence public.contract_submissions_id_seq, public.contract_events_id_seq to service_role;

-- Private bucket for signed copies (no policies: only the service role can read or write it).
insert into storage.buckets (id, name, public) values ('contracts', 'contracts', false)
on conflict (id) do nothing;

-- Activity log: one more column (contract) and one more row type (contract.event). create or replace keeps the
-- security_invoker option and the grants; new column is appended at the end, as Postgres requires.
create or replace view public.activity_log as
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
    NULL::json AS contract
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
    NULL::json AS contract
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
    NULL::json AS contract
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
    NULL::json AS contract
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
    NULL::json AS contract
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
    NULL::json AS contract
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
    json_build_object('id', ce.id, 'contract_id', ce.contract_id, 'contact_id', ce.contact_id, 'event', ce.event, 'detail', ce.detail, 'contact_name', COALESCE(NULLIF(cs.lead_name, ''::text), btrim((COALESCE(co.first_name, ''::text) || ' '::text) || COALESCE(NULLIF(co.last_name, '-'::text), ''::text)))) AS contract
   FROM contract_events ce
     JOIN contract_submissions cs ON cs.id = ce.contract_id
     LEFT JOIN contacts co ON co.id = ce.contact_id;
