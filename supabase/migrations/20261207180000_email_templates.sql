-- Email templates + sending from the lead page + replies logged as notes (Dec 7 2026).
-- Requested by Gavriel: "I need to send email templates from the CRM. They need to select from template
-- and emails and drop off for all the different scenarios." and "Add responses to the notes in the CRM."
--   email_settings  one row: from name/address, reply domain, booking link (admins edit, everyone reads)
--   email_templates one row per template: name, scenario, subject, body, active, sort order (admins edit, everyone reads)
--   emails_sent     every email sent from a lead page (status sent / test / failed); written by Edge Function email-send only
--   email_replies   every reply received from a lead; written by Edge Function email-inbound only (service role,
--                   so replies keep arriving and logging during the Shabbat lock like the other intake functions)
-- Shabbat lock: the restrictive shabbat_lock policy is applied to the four new tables at the end of this file.

create table if not exists public.email_settings (
  id integer primary key default 1 check (id = 1),
  from_name text not null default 'The Ecom Syndicate',
  from_email text not null default 'team@ecomsyndicatehq.com',
  reply_domain text,               -- e.g. reply.ecomsyndicatehq.com or <id>.resend.app; null = replies go only to the rep
  booking_link text not null default 'https://calendly.com/ernestponz/30min',
  updated_at timestamptz not null default now()
);
insert into public.email_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.email_templates (
  id bigint generated always as identity primary key,
  name text not null,
  scenario text not null,
  subject text not null,
  body text not null,
  active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists email_templates_scenario_idx on public.email_templates (scenario, sort_order);

create table if not exists public.emails_sent (
  id bigint generated always as identity primary key,
  contact_id bigint references public.contacts(id) on delete set null,
  template_id bigint references public.email_templates(id) on delete set null,
  template_name text,
  scenario text,
  sales_id bigint references public.sales(id) on delete set null,
  from_email text,
  to_email text not null,
  reply_to text[],
  subject text not null,
  body text not null,
  status text not null check (status in ('sending','sent','test','failed')),
  provider_id text,
  reply_token text not null unique,
  error text,
  note_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists emails_sent_contact_idx on public.emails_sent (contact_id, created_at desc);
create index if not exists emails_sent_to_idx on public.emails_sent (lower(to_email), created_at desc);

create table if not exists public.email_replies (
  id bigint generated always as identity primary key,
  email_sent_id bigint references public.emails_sent(id) on delete set null,
  contact_id bigint references public.contacts(id) on delete set null,
  from_email text not null,
  from_name text,
  to_emails text[],
  subject text,
  text_body text,
  provider_id text unique,
  matched_by text check (matched_by in ('reply_token','in_reply_to','sender_email','none')),
  is_test boolean not null default false,
  note_id bigint,
  received_at timestamptz not null default now()
);
create index if not exists email_replies_contact_idx on public.email_replies (contact_id, received_at desc);
create index if not exists email_replies_sent_idx on public.email_replies (email_sent_id);

alter table public.email_settings enable row level security;
alter table public.email_templates enable row level security;
alter table public.emails_sent enable row level security;
alter table public.email_replies enable row level security;

drop policy if exists "email_settings read" on public.email_settings;
create policy "email_settings read" on public.email_settings for select to authenticated using (true);
drop policy if exists "email_settings admin" on public.email_settings;
create policy "email_settings admin" on public.email_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "email_templates read" on public.email_templates;
create policy "email_templates read" on public.email_templates for select to authenticated using (true);
drop policy if exists "email_templates admin" on public.email_templates;
create policy "email_templates admin" on public.email_templates for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "emails_sent read" on public.emails_sent;
create policy "emails_sent read" on public.emails_sent for select to authenticated using (true);
drop policy if exists "email_replies read" on public.email_replies;
create policy "email_replies read" on public.email_replies for select to authenticated using (true);

-- Whole-table grants only (list pages select *).
grant select on public.email_settings, public.email_templates, public.emails_sent, public.email_replies to authenticated;
grant update on public.email_settings to authenticated;
grant insert, update, delete on public.email_templates to authenticated;
grant all on public.email_settings, public.email_templates, public.emails_sent, public.email_replies to service_role;
grant usage, select on sequence public.email_templates_id_seq to authenticated;
grant usage, select on sequence public.email_templates_id_seq, public.emails_sent_id_seq, public.email_replies_id_seq to service_role;

-- Starter templates (no prices anywhere). Only seeded when the table is empty.
insert into public.email_templates (name, scenario, subject, body, active, sort_order)
select * from (values
  ('Missed you on the phone', 'No answer', 'Sorry I missed you, {{first_name}}', 'Hi {{first_name}},

I just tried calling you about your request to The Ecom Syndicate, but I couldn''t reach you.

We build and grow done-for-you online stores, and I''d love to hear what you have in mind. You can pick a time that works for you here:
{{booking_link}}

Or just reply to this email and I''ll call you when it suits you.

Thanks,
{{rep_name}}
The Ecom Syndicate', true, 10),
  ('Left you a voicemail', 'Left voicemail', 'I left you a voicemail, {{first_name}}', 'Hi {{first_name}},

I just left you a quick voicemail. I''m reaching out about your request to The Ecom Syndicate.

If it''s easier, grab a time on my calendar here and we''ll talk then:
{{booking_link}}

Talk soon,
{{rep_name}}
The Ecom Syndicate', true, 20),
  ('Line was busy', 'Busy, call back', 'I''ll try you again, {{first_name}}', 'Hi {{first_name}},

I tried calling, but the line was busy. No problem, I''ll try you again soon.

If you''d rather pick the time yourself, you can book it here:
{{booking_link}}

Thanks,
{{rep_name}}
The Ecom Syndicate', true, 30),
  ('Info you asked for', 'Spoke, interested, send info', 'Great speaking with you, {{first_name}}', 'Hi {{first_name}},

Great speaking with you today! As promised, here''s a quick summary of how we work:

- We build your online store for you, done-for-you.
- We set up the products, the store design and the ads.
- Our team helps you grow it, step by step.

The next step is a short call to plan your store. You can book it here:
{{booking_link}}

Any questions, just reply to this email.

Best,
{{rep_name}}
The Ecom Syndicate', true, 40),
  ('Thanks for your time', 'Spoke, not interested', 'Thanks for your time, {{first_name}}', 'Hi {{first_name}},

Thanks for taking the time to talk with me today. I understand it''s not the right fit for you right now.

If anything changes, just reply to this email and I''ll be happy to help.

All the best,
{{rep_name}}
The Ecom Syndicate', true, 50),
  ('Calling you back as asked', 'Call back later (asked for a time)', 'Talk soon, {{first_name}}', 'Hi {{first_name}},

Thanks for letting me know a better time to talk. I''ll call you back then.

If the time no longer works, you can pick a new one here:
{{booking_link}}

Talk soon,
{{rep_name}}
The Ecom Syndicate', true, 60),
  ('Meeting confirmation', 'Booked a call or meeting', 'You''re booked, {{first_name}}', 'Hi {{first_name}},

Thanks for booking a call with us. You''re all set for {{meeting_time}}.

Join here: {{meeting_link}}

On the call we''ll talk about your goals and how we can build your store for you. It takes about 30 minutes.

If you need to change the time, just reply to this email.

See you then,
{{rep_name}}
The Ecom Syndicate', true, 70),
  ('Meeting reminder', 'Meeting reminder', 'Reminder: our call {{meeting_time}}', 'Hi {{first_name}},

Just a friendly reminder about our call on {{meeting_time}}.

Join here: {{meeting_link}}

If something came up, just reply and we''ll find a new time.

See you soon,
{{rep_name}}
The Ecom Syndicate', true, 80),
  ('Thanks for the meeting', 'Meeting completed', 'Thanks for meeting with us, {{first_name}}', 'Hi {{first_name}},

Thanks for meeting with us today. It was great to learn more about your goals.

As we discussed, the next step is up to you. If you have any questions, just reply to this email and I''ll get back to you.

Best,
{{rep_name}}
The Ecom Syndicate', true, 90),
  ('Welcome aboard', 'Sale / Closed won', 'Welcome to The Ecom Syndicate, {{first_name}}!', 'Hi {{first_name}},

Welcome aboard! We''re excited to start building your store with you.

Our team will be in touch shortly with the next steps. If you have any questions in the meantime, just reply to this email.

Welcome to the team,
{{rep_name}}
The Ecom Syndicate', true, 100),
  ('Not the right fit right now', 'Not qualified (budget or ad spend)', 'Thanks for your interest, {{first_name}}', 'Hi {{first_name}},

Thanks again for your interest in The Ecom Syndicate and for your time on the phone.

From what we discussed, it may not be the right time to start just yet. When things change, just reply to this email and we''ll pick it up from there.

Wishing you the best,
{{rep_name}}
The Ecom Syndicate', true, 110),
  ('Already with an agency', 'Already working with another agency', 'Thanks, {{first_name}}', 'Hi {{first_name}},

Thanks for letting me know you''re already working with another agency. I hope it goes really well for you.

If you ever want a second opinion or a fresh plan for your store, just reply to this email. We''re happy to help.

All the best,
{{rep_name}}
The Ecom Syndicate', true, 120),
  ('Checking in', 'Follow-up', 'Checking in, {{first_name}}', 'Hi {{first_name}},

Just checking in to see if you''re still interested in building your online store with The Ecom Syndicate.

If you are, you can pick a time to talk here:
{{booking_link}}

Or simply reply to this email.

Thanks,
{{rep_name}}
The Ecom Syndicate', true, 130)
) v(name, scenario, subject, body, active, sort_order)
where not exists (select 1 from public.email_templates);

-- Shabbat lock guard on the new tables (same restrictive policy as every other table).
do $$ declare t text; begin
  foreach t in array array['email_settings','email_templates','emails_sent','email_replies'] loop
    execute format('drop policy if exists shabbat_lock on public.%I', t);
    execute format('create policy shabbat_lock on public.%I as restrictive for all to anon, authenticated using (not public.crm_is_locked()) with check (not public.crm_is_locked())', t);
  end loop;
end $$;
