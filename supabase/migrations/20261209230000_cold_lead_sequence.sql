-- Cold-lead re-engagement sequence (Dec 9, 2026). Approved by Ernest: "ok go live with these",
-- "do one time start of the sequence to old cold leads too", "if they reply put note in crm and change back to warm".
--   email_sequence_steps        the 5 approved emails (subject, preview, text + HTML with {{merge_fields}}), Day 0/4/10/17/25
--   email_sequence_enrollments  one row per lead per sequence; cold_at / day0_date = Day 0; unsubscribe token
--   email_sequence_sends        one row per sent step (unique, so a step can never go twice)
--   email_unsubscribes          addresses / leads that opted out (link or "unsubscribe" reply); never emailed again by a sequence
-- Enrollment: AFTER UPDATE OF status trigger on contacts (anything -> cold). Inserts are never enrolled.
-- Stops: status leaves cold, reply (email_replies insert), unsubscribe, no email (checked at send time).
-- Any reply from a lead: the reply note gets a label with what it answered, cold -> warm / warm -> hot, sequence stops.
--   An "unsubscribe" reply marks them unsubscribed and leaves the temperature alone.
-- Sending: Edge Function cold-sequence-send (Resend, text + HTML), called by pg_cron at 10:00 America/New_York.
-- Existing tables are not altered (only new triggers added on contacts and email_replies).

create table if not exists public.email_sequence_steps (
  id bigint generated always as identity primary key,
  sequence_key text not null,
  step integer not null,
  send_day integer not null,
  name text not null,
  subject text not null,
  preview_text text,
  body_text text not null,
  body_html text not null,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (sequence_key, step)
);

create table if not exists public.email_sequence_enrollments (
  id bigint generated always as identity primary key,
  sequence_key text not null default 'cold_lead',
  contact_id bigint not null references public.contacts(id) on delete cascade,
  cold_at timestamptz not null default now(),
  day0_date date not null default ((now() at time zone 'America/New_York')::date),
  status text not null default 'active' check (status in ('active','stopped','completed')),
  stop_reason text,
  stopped_at timestamptz,
  last_step_sent integer not null default 0,
  unsubscribe_token text not null unique default (replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','')),
  source text not null default 'turned_cold' check (source in ('turned_cold','backfill','test')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sequence_key, contact_id)
);
create index if not exists email_sequence_enrollments_active_idx on public.email_sequence_enrollments (status, day0_date);

create table if not exists public.email_sequence_sends (
  id bigint generated always as identity primary key,
  enrollment_id bigint not null references public.email_sequence_enrollments(id) on delete cascade,
  step integer not null,
  email_sent_id bigint references public.emails_sent(id) on delete set null,
  status text not null default 'sending' check (status in ('sending','sent','failed')),
  error text,
  created_at timestamptz not null default now(),
  unique (enrollment_id, step)
);
create index if not exists email_sequence_sends_sent_idx on public.email_sequence_sends (email_sent_id);

create table if not exists public.email_unsubscribes (
  id bigint generated always as identity primary key,
  email text not null,
  contact_id bigint references public.contacts(id) on delete set null,
  enrollment_id bigint references public.email_sequence_enrollments(id) on delete set null,
  source text not null check (source in ('link','reply','admin')),
  created_at timestamptz not null default now()
);
create unique index if not exists email_unsubscribes_email_uidx on public.email_unsubscribes (lower(email));
create index if not exists email_unsubscribes_contact_idx on public.email_unsubscribes (contact_id);

alter table public.email_sequence_steps enable row level security;
alter table public.email_sequence_enrollments enable row level security;
alter table public.email_sequence_sends enable row level security;
alter table public.email_unsubscribes enable row level security;
do $$ declare t text; begin
  foreach t in array array['email_sequence_steps','email_sequence_enrollments','email_sequence_sends','email_unsubscribes'] loop
    execute format('drop policy if exists "%s read" on public.%I', t, t);
    execute format('create policy "%s read" on public.%I for select to authenticated using (true)', t, t);
    execute format('drop policy if exists shabbat_lock on public.%I', t);
    execute format('create policy shabbat_lock on public.%I as restrictive for all to anon, authenticated using (not public.crm_is_locked()) with check (not public.crm_is_locked())', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;

-- The 5 approved emails (exact text + HTML from email-sequences/html/, footer with the mailing address).
insert into public.email_sequence_steps (sequence_key, step, send_day, name, subject, preview_text, body_text, body_html) values
  ('cold_lead', 1, 0, $esy$Cold lead sequence 1/5$esy$, $esy$Step 1: What choosing a product and a supplier costs$esy$, $esy$Sample costs, waiting time and the hidden costs of a first order.$esy$, $esy$Hi {{first_name}},

You looked into ecommerce with us a little while ago. Here's a short series on what building an ecommerce business yourself really costs, in money and in time.

Step 1: Choosing a product and a supplier

Cost: For apparel, Alibaba's guidance lists stock samples at about $15 to $50 plus delivery, and custom samples at $50 to $150 plus delivery.
Time: A custom sample often takes 2 to 4 weeks before it ships, plus delivery.

Hidden costs:
- A sample that fails your quality check means paying for another.
- Manufacturers often want a first order of hundreds of units. Shopify gives an example: 500 units at $2 each is $1,000 before shipping.

Quick tip: Compare a few suppliers on price, minimum order and production time.

Already selling? The same checks apply to your next product.

Reply and tell me which product you're thinking about or already sell.

Best,
{{rep_name}}
The Ecom Syndicate

Running total so far (Doing it yourself)
Step 1, Product and samples: $15–$150, 2–4 weeks
Total: $15–$150, 2–4 weeks
Holding stock? Add $1,000 or more for a first bulk order.

--
Don't want these emails? Reply "unsubscribe" and we'll remove you from our list.
{{unsubscribe_url}}
The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139
$esy$, $esy$<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>Step 1: What choosing a product and a supplier costs</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
  body, table, td, p { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table, td { mso-table-lspace:0pt; mso-table-rspace:0pt; border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; }
  @media only screen and (max-width:620px) {
    .wrap { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .hpx { padding-left:20px !important; padding-right:20px !important; }
    .tally tr { display:block !important; }
    .tally td.c-step, .tally td.c-money, .tally td.c-time { display:block !important; width:auto !important; padding-left:18px !important; padding-right:18px !important; }
    .tally td.c-step { padding-top:12px !important; padding-bottom:2px !important; }
    .tally td.c-money { padding-top:0 !important; padding-bottom:0 !important; }
    .tally td.c-time { padding-top:0 !important; padding-bottom:10px !important; }
    .tally td[colspan] { display:block !important; }
  }
  .m-lab { display:none; }
  .nw { white-space:nowrap; }
  @media only screen and (max-width:620px) {
    .m-lab { display:inline !important; color:#b0b8cc !important; font-size:12px !important; font-weight:bold !important; letter-spacing:1px; text-transform:uppercase; }
    .tally tr.hdr { display:none !important; }
    .tally tr.tot td { border-top:0 !important; }
    .tally tr.tot td.c-step { border-top:2px solid #d4af37 !important; }
    .ttl { letter-spacing:1px !important; font-size:14px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#f1efe8;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Sample costs, waiting time and the hidden costs of a first order.&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1efe8" style="background-color:#f1efe8;">
<tr><td align="center" style="padding:24px 10px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;">
  <tr><td bgcolor="#080e20" class="hpx" style="background-color:#080e20;padding:22px 36px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle" width="6" style="width:6px;background-color:#d4af37;font-size:1px;line-height:1px;">&nbsp;</td>
      <td valign="middle" style="padding-left:12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:#f6f4ee;">The Ecom Syndicate</td>
    </tr></table>
  </td></tr>
  <tr><td bgcolor="#d4af37" height="4" style="background-color:#d4af37;height:4px;font-size:1px;line-height:4px;">&nbsp;</td></tr>
  <tr><td class="px" bgcolor="#ffffff" style="background-color:#ffffff;padding:32px 36px 30px 36px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:26px;color:#1d2233;">
<p style="margin:0 0 16px 0;">Hi {{first_name}},</p><p style="margin:0 0 16px 0;">You looked into ecommerce with us a little while ago. Here's a short series on what building an ecommerce business yourself really costs, in money and in time.</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 14px 0;"><tr><td style="border-left:5px solid #d4af37;padding:2px 0 2px 12px;font-family:Arial,Helvetica,sans-serif;font-size:21px;line-height:28px;font-weight:bold;color:#080e20;">Step 1: Choosing a product and a supplier</td></tr></table><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Cost:</span> For apparel, Alibaba's guidance lists stock samples at about $15 to $50 plus delivery, and custom samples at $50 to $150 plus delivery.<br><span style="font-weight:bold;color:#080e20;">Time:</span> A custom sample often takes 2 to 4 weeks before it ships, plus delivery.</p><p style="margin:0 0 6px 0;"><span style="font-weight:bold;color:#080e20;">Hidden costs:</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;"><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">A sample that fails your quality check means paying for another.</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Manufacturers often want a first order of hundreds of units. Shopify gives an example: 500 units at $2 each is $1,000 before shipping.</td></tr></table><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Quick tip:</span> Compare a few suppliers on price, minimum order and production time.</p><p style="margin:0 0 16px 0;">Already selling? The same checks apply to your next product.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 22px 0;"><tr><td bgcolor="#faf6ea" style="background-color:#faf6ea;border-left:4px solid #d4af37;border-radius:4px;padding:14px 18px;font-family:Arial,Helvetica,sans-serif;font-size:17px;line-height:26px;color:#1d2233;">Reply and tell me which product you're thinking about or already sell.</td></tr></table><p style="margin:0 0 24px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Best,<br><span style="font-weight:bold;color:#080e20;">{{rep_name}}</span><br><span style="color:#5b6070;font-size:14px;letter-spacing:1px;text-transform:uppercase;">The Ecom Syndicate</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 0 0;border:1px solid #d4af37;border-radius:10px;border-collapse:separate;"><tr><td bgcolor="#080e20" style="background-color:#080e20;border-radius:8px;padding:0;"><table role="presentation" class="tally" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td colspan="3" style="padding:18px 22px 8px 22px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#d4af37;">Running total so far (Doing it yourself)</td></tr><tr class="hdr"><td class="c-step" width="33%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-left:22px;width:33%;">Step</td><td class="c-money" width="38%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);width:38%;">Money</td><td class="c-time" width="29%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-right:22px;width:29%;">Time</td></tr><tr class="newest" bgcolor="#16213f"><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-left:22px;">Step 1, Product and samples</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span><span class="nw">$15–$150</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>2–4 weeks</td></tr><tr class="tot"><td class="c-step" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-left:22px;">Total</td><td class="c-money" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span><span class="nw">$15–$150</span></td><td class="c-time" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>2–4 weeks</td></tr><tr><td colspan="3" style="padding:0 22px 16px 22px;"><div style="border-top:1px solid rgba(212,175,55,.25);padding-top:10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#b0b8cc;font-style:italic;">Holding stock? Add $1,000 or more for a first bulk order.</div></td></tr></table></td></tr></table>
  </td></tr>
  <tr><td class="px" bgcolor="#f7f5ef" style="background-color:#f7f5ef;border-top:1px solid #e6e1d2;padding:18px 36px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#5b6070;text-align:center;">Don't want these emails? Reply "<a href="{{unsubscribe_url}}" style="color:#5b6070;text-decoration:underline;">unsubscribe</a>" and we'll remove you from our list.<br><span style="color:#7a7f8c;">The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139</span></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
$esy$),
  ('cold_lead', 2, 4, $esy$Cold lead sequence 2/5$esy$, $esy$Step 2: What designing your store costs$esy$, $esy$Shopify, domain, theme and app costs, build time, and your running total.$esy$, $esy$Hi {{first_name}},

Step 2: Designing and setting up your store

Cost:
- Shopify Basic plan: $39 a month, or $29 a month paid yearly.
- Domain: From about $9 a year.
- Theme and design: About $5,000 one time.
- Apps: They add up. Reviews app: $15 a month. Supplier app: Up to $100 a month.

Time: A simple store on a prebuilt Shopify theme can launch in a few days if your photos and descriptions are ready.

Hidden cost: Card processing takes 2.9% + 30¢ of every online sale on Basic.

Quick tips: Fast on mobile, one clear offer, reviews.

Reply "store" and tell me if you're starting fresh or already selling.

Best,
{{rep_name}}
The Ecom Syndicate

Running total so far (Doing it yourself)
Step 1, Product and samples: $15–$150, 2–4 weeks
Step 2, Store setup: $5,000 + $29–$39/mo + apps, A few days
Total: $5,015–$5,150 + $29–$39/mo, 2–5 weeks
Holding stock? Add $1,000 or more for a first bulk order.

--
Don't want these emails? Reply "unsubscribe" and we'll remove you from our list.
{{unsubscribe_url}}
The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139
$esy$, $esy$<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>Step 2: What designing your store costs</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
  body, table, td, p { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table, td { mso-table-lspace:0pt; mso-table-rspace:0pt; border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; }
  @media only screen and (max-width:620px) {
    .wrap { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .hpx { padding-left:20px !important; padding-right:20px !important; }
    .tally tr { display:block !important; }
    .tally td.c-step, .tally td.c-money, .tally td.c-time { display:block !important; width:auto !important; padding-left:18px !important; padding-right:18px !important; }
    .tally td.c-step { padding-top:12px !important; padding-bottom:2px !important; }
    .tally td.c-money { padding-top:0 !important; padding-bottom:0 !important; }
    .tally td.c-time { padding-top:0 !important; padding-bottom:10px !important; }
    .tally td[colspan] { display:block !important; }
  }
  .m-lab { display:none; }
  .nw { white-space:nowrap; }
  @media only screen and (max-width:620px) {
    .m-lab { display:inline !important; color:#b0b8cc !important; font-size:12px !important; font-weight:bold !important; letter-spacing:1px; text-transform:uppercase; }
    .tally tr.hdr { display:none !important; }
    .tally tr.tot td { border-top:0 !important; }
    .tally tr.tot td.c-step { border-top:2px solid #d4af37 !important; }
    .ttl { letter-spacing:1px !important; font-size:14px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#f1efe8;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Shopify, domain, theme and app costs, build time, and your running total.&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1efe8" style="background-color:#f1efe8;">
<tr><td align="center" style="padding:24px 10px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;">
  <tr><td bgcolor="#080e20" class="hpx" style="background-color:#080e20;padding:22px 36px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle" width="6" style="width:6px;background-color:#d4af37;font-size:1px;line-height:1px;">&nbsp;</td>
      <td valign="middle" style="padding-left:12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:#f6f4ee;">The Ecom Syndicate</td>
    </tr></table>
  </td></tr>
  <tr><td bgcolor="#d4af37" height="4" style="background-color:#d4af37;height:4px;font-size:1px;line-height:4px;">&nbsp;</td></tr>
  <tr><td class="px" bgcolor="#ffffff" style="background-color:#ffffff;padding:32px 36px 30px 36px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:26px;color:#1d2233;">
<p style="margin:0 0 16px 0;">Hi {{first_name}},</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 14px 0;"><tr><td style="border-left:5px solid #d4af37;padding:2px 0 2px 12px;font-family:Arial,Helvetica,sans-serif;font-size:21px;line-height:28px;font-weight:bold;color:#080e20;">Step 2: Designing and setting up your store</td></tr></table><p style="margin:0 0 6px 0;"><span style="font-weight:bold;color:#080e20;">Cost:</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;"><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Shopify Basic plan: $39 a month, or $29 a month paid yearly.</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Domain: From about $9 a year.</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Theme and design: About $5,000 one time.</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Apps: They add up. Reviews app: $15 a month. Supplier app: Up to $100 a month.</td></tr></table><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Time:</span> A simple store on a prebuilt Shopify theme can launch in a few days if your photos and descriptions are ready.</p><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Hidden cost:</span> Card processing takes 2.9% + 30¢ of every online sale on Basic.</p><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Quick tips:</span> Fast on mobile, one clear offer, reviews.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 22px 0;"><tr><td bgcolor="#faf6ea" style="background-color:#faf6ea;border-left:4px solid #d4af37;border-radius:4px;padding:14px 18px;font-family:Arial,Helvetica,sans-serif;font-size:17px;line-height:26px;color:#1d2233;">Reply "<span style="color:#080e20;font-weight:bold;">store</span>" and tell me if you're starting fresh or already selling.</td></tr></table><p style="margin:0 0 24px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Best,<br><span style="font-weight:bold;color:#080e20;">{{rep_name}}</span><br><span style="color:#5b6070;font-size:14px;letter-spacing:1px;text-transform:uppercase;">The Ecom Syndicate</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 0 0;border:1px solid #d4af37;border-radius:10px;border-collapse:separate;"><tr><td bgcolor="#080e20" style="background-color:#080e20;border-radius:8px;padding:0;"><table role="presentation" class="tally" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td colspan="3" style="padding:18px 22px 8px 22px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#d4af37;">Running total so far (Doing it yourself)</td></tr><tr class="hdr"><td class="c-step" width="33%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-left:22px;width:33%;">Step</td><td class="c-money" width="38%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);width:38%;">Money</td><td class="c-time" width="29%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-right:22px;width:29%;">Time</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 1, Product and samples</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span><span class="nw">$15–$150</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>2–4 weeks</td></tr><tr class="newest" bgcolor="#16213f"><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-left:22px;">Step 2, Store setup</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span>$5,000 + $29–$39/mo + apps</td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>A few days</td></tr><tr class="tot"><td class="c-step" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-left:22px;">Total</td><td class="c-money" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span><span class="nw">$5,015–$5,150</span> + $29–$39/mo</td><td class="c-time" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>2–5 weeks</td></tr><tr><td colspan="3" style="padding:0 22px 16px 22px;"><div style="border-top:1px solid rgba(212,175,55,.25);padding-top:10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#b0b8cc;font-style:italic;">Holding stock? Add $1,000 or more for a first bulk order.</div></td></tr></table></td></tr></table>
  </td></tr>
  <tr><td class="px" bgcolor="#f7f5ef" style="background-color:#f7f5ef;border-top:1px solid #e6e1d2;padding:18px 36px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#5b6070;text-align:center;">Don't want these emails? Reply "<a href="{{unsubscribe_url}}" style="color:#5b6070;text-decoration:underline;">unsubscribe</a>" and we'll remove you from our list.<br><span style="color:#7a7f8c;">The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139</span></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
$esy$),
  ('cold_lead', 3, 10, $esy$Cold lead sequence 3/5$esy$, $esy$Step 3: What the first month of ad testing costs$esy$, $esy$Why the first month of ad testing costs far more, and your running total.$esy$, $esy$Hi {{first_name}},

Step 3: Getting traffic with ads

Cost: Your first month of ad testing costs far more than later months. Meta needs about 50 purchases a week for an ad set to finish learning. At a median cost of $40.10 per purchase on Meta, that's about $2,000 a week, or about $8,000 in 4 weeks. Depending on the product category, it runs about $1,500 to $2,700 a week.
Time: Most new stores need weeks of marketing for their first sale.

Hidden costs: Much of that first-month spend buys data, not sales. Some tests fail, and creatives wear out. Later months can cost less once you know what works.

Reply with your biggest question about ads, and I'll answer it.

Best,
{{rep_name}}
The Ecom Syndicate

Running total so far (Doing it yourself)
Step 1, Product and samples: $15–$150, 2–4 weeks
Step 2, Store setup: $5,000 + $29–$39/mo + apps, A few days
Step 3, First month of ads: About $8,000, About 4 weeks
Total: About $13,050–$13,200, About 6–9 weeks
Holding stock? Add $1,000 or more for a first bulk order.

--
Don't want these emails? Reply "unsubscribe" and we'll remove you from our list.
{{unsubscribe_url}}
The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139
$esy$, $esy$<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>Step 3: What the first month of ad testing costs</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
  body, table, td, p { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table, td { mso-table-lspace:0pt; mso-table-rspace:0pt; border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; }
  @media only screen and (max-width:620px) {
    .wrap { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .hpx { padding-left:20px !important; padding-right:20px !important; }
    .tally tr { display:block !important; }
    .tally td.c-step, .tally td.c-money, .tally td.c-time { display:block !important; width:auto !important; padding-left:18px !important; padding-right:18px !important; }
    .tally td.c-step { padding-top:12px !important; padding-bottom:2px !important; }
    .tally td.c-money { padding-top:0 !important; padding-bottom:0 !important; }
    .tally td.c-time { padding-top:0 !important; padding-bottom:10px !important; }
    .tally td[colspan] { display:block !important; }
  }
  .m-lab { display:none; }
  .nw { white-space:nowrap; }
  @media only screen and (max-width:620px) {
    .m-lab { display:inline !important; color:#b0b8cc !important; font-size:12px !important; font-weight:bold !important; letter-spacing:1px; text-transform:uppercase; }
    .tally tr.hdr { display:none !important; }
    .tally tr.tot td { border-top:0 !important; }
    .tally tr.tot td.c-step { border-top:2px solid #d4af37 !important; }
    .ttl { letter-spacing:1px !important; font-size:14px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#f1efe8;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Why the first month of ad testing costs far more, and your running total.&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1efe8" style="background-color:#f1efe8;">
<tr><td align="center" style="padding:24px 10px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;">
  <tr><td bgcolor="#080e20" class="hpx" style="background-color:#080e20;padding:22px 36px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle" width="6" style="width:6px;background-color:#d4af37;font-size:1px;line-height:1px;">&nbsp;</td>
      <td valign="middle" style="padding-left:12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:#f6f4ee;">The Ecom Syndicate</td>
    </tr></table>
  </td></tr>
  <tr><td bgcolor="#d4af37" height="4" style="background-color:#d4af37;height:4px;font-size:1px;line-height:4px;">&nbsp;</td></tr>
  <tr><td class="px" bgcolor="#ffffff" style="background-color:#ffffff;padding:32px 36px 30px 36px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:26px;color:#1d2233;">
<p style="margin:0 0 16px 0;">Hi {{first_name}},</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 14px 0;"><tr><td style="border-left:5px solid #d4af37;padding:2px 0 2px 12px;font-family:Arial,Helvetica,sans-serif;font-size:21px;line-height:28px;font-weight:bold;color:#080e20;">Step 3: Getting traffic with ads</td></tr></table><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Cost:</span> Your first month of ad testing costs far more than later months. Meta needs about 50 purchases a week for an ad set to finish learning. At a median cost of $40.10 per purchase on Meta, that's about $2,000 a week, or about $8,000 in 4 weeks. Depending on the product category, it runs about $1,500 to $2,700 a week.<br><span style="font-weight:bold;color:#080e20;">Time:</span> Most new stores need weeks of marketing for their first sale.</p><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Hidden costs:</span> Much of that first-month spend buys data, not sales. Some tests fail, and creatives wear out. Later months can cost less once you know what works.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 22px 0;"><tr><td bgcolor="#faf6ea" style="background-color:#faf6ea;border-left:4px solid #d4af37;border-radius:4px;padding:14px 18px;font-family:Arial,Helvetica,sans-serif;font-size:17px;line-height:26px;color:#1d2233;">Reply with your biggest question about ads, and I'll answer it.</td></tr></table><p style="margin:0 0 24px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Best,<br><span style="font-weight:bold;color:#080e20;">{{rep_name}}</span><br><span style="color:#5b6070;font-size:14px;letter-spacing:1px;text-transform:uppercase;">The Ecom Syndicate</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 0 0;border:1px solid #d4af37;border-radius:10px;border-collapse:separate;"><tr><td bgcolor="#080e20" style="background-color:#080e20;border-radius:8px;padding:0;"><table role="presentation" class="tally" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td colspan="3" style="padding:18px 22px 8px 22px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#d4af37;">Running total so far (Doing it yourself)</td></tr><tr class="hdr"><td class="c-step" width="33%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-left:22px;width:33%;">Step</td><td class="c-money" width="38%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);width:38%;">Money</td><td class="c-time" width="29%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-right:22px;width:29%;">Time</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 1, Product and samples</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span><span class="nw">$15–$150</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>2–4 weeks</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 2, Store setup</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span>$5,000 + $29–$39/mo + apps</td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>A few days</td></tr><tr class="newest" bgcolor="#16213f"><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-left:22px;">Step 3, First month of ads</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span><span class="nw">About $8,000</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>About 4 weeks</td></tr><tr class="tot"><td class="c-step" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-left:22px;">Total</td><td class="c-money" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span><span class="nw">About <span class="nw">$13,050–$13,200</span></span></td><td class="c-time" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span><span class="nw">About 6–9 weeks</span></td></tr><tr><td colspan="3" style="padding:0 22px 16px 22px;"><div style="border-top:1px solid rgba(212,175,55,.25);padding-top:10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#b0b8cc;font-style:italic;">Holding stock? Add $1,000 or more for a first bulk order.</div></td></tr></table></td></tr></table>
  </td></tr>
  <tr><td class="px" bgcolor="#f7f5ef" style="background-color:#f7f5ef;border-top:1px solid #e6e1d2;padding:18px 36px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#5b6070;text-align:center;">Don't want these emails? Reply "<a href="{{unsubscribe_url}}" style="color:#5b6070;text-decoration:underline;">unsubscribe</a>" and we'll remove you from our list.<br><span style="color:#7a7f8c;">The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139</span></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
$esy$),
  ('cold_lead', 4, 17, $esy$Cold lead sequence 4/5$esy$, $esy$Step 4: The time and cost of running the store$esy$, $esy$Weekly tasks, fulfillment time, returns, chargeback fees and your running total.$esy$, $esy$Hi {{first_name}},

Step 4: Running the store day to day

Time: This step never ends. Every week brings supplier orders, tracking, customer emails, returns and chargebacks, stock reorders and new ad creatives.

Costs and delays:
- For US stores shipping to US customers, fulfillment usually takes 3 to 5 days.
- Online returns were an estimated 19.3% of ecommerce sales in 2025. Each one takes time and often involves return shipping.
- A chargeback costs the disputed amount plus a fee: $15 with Shopify Payments in the US.

Reply and tell me which part of this list you'd most like off your plate.

Best,
{{rep_name}}
The Ecom Syndicate

Running total so far (Doing it yourself)
Step 1, Product and samples: $15–$150, 2–4 weeks
Step 2, Store setup: $5,000 + $29–$39/mo + apps, A few days
Step 3, First month of ads: About $8,000, About 4 weeks
Step 4, Running the store: Returns + chargeback fees, Weekly, ongoing
Total: About $13,050–$13,200 + returns and chargebacks, About 6–9 weeks, then weekly
Holding stock? Add $1,000 or more for a first bulk order.

--
Don't want these emails? Reply "unsubscribe" and we'll remove you from our list.
{{unsubscribe_url}}
The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139
$esy$, $esy$<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>Step 4: The time and cost of running the store</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
  body, table, td, p { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table, td { mso-table-lspace:0pt; mso-table-rspace:0pt; border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; }
  @media only screen and (max-width:620px) {
    .wrap { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .hpx { padding-left:20px !important; padding-right:20px !important; }
    .tally tr { display:block !important; }
    .tally td.c-step, .tally td.c-money, .tally td.c-time { display:block !important; width:auto !important; padding-left:18px !important; padding-right:18px !important; }
    .tally td.c-step { padding-top:12px !important; padding-bottom:2px !important; }
    .tally td.c-money { padding-top:0 !important; padding-bottom:0 !important; }
    .tally td.c-time { padding-top:0 !important; padding-bottom:10px !important; }
    .tally td[colspan] { display:block !important; }
  }
  .m-lab { display:none; }
  .nw { white-space:nowrap; }
  @media only screen and (max-width:620px) {
    .m-lab { display:inline !important; color:#b0b8cc !important; font-size:12px !important; font-weight:bold !important; letter-spacing:1px; text-transform:uppercase; }
    .tally tr.hdr { display:none !important; }
    .tally tr.tot td { border-top:0 !important; }
    .tally tr.tot td.c-step { border-top:2px solid #d4af37 !important; }
    .ttl { letter-spacing:1px !important; font-size:14px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#f1efe8;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Weekly tasks, fulfillment time, returns, chargeback fees and your running total.&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1efe8" style="background-color:#f1efe8;">
<tr><td align="center" style="padding:24px 10px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;">
  <tr><td bgcolor="#080e20" class="hpx" style="background-color:#080e20;padding:22px 36px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle" width="6" style="width:6px;background-color:#d4af37;font-size:1px;line-height:1px;">&nbsp;</td>
      <td valign="middle" style="padding-left:12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:#f6f4ee;">The Ecom Syndicate</td>
    </tr></table>
  </td></tr>
  <tr><td bgcolor="#d4af37" height="4" style="background-color:#d4af37;height:4px;font-size:1px;line-height:4px;">&nbsp;</td></tr>
  <tr><td class="px" bgcolor="#ffffff" style="background-color:#ffffff;padding:32px 36px 30px 36px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:26px;color:#1d2233;">
<p style="margin:0 0 16px 0;">Hi {{first_name}},</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 14px 0;"><tr><td style="border-left:5px solid #d4af37;padding:2px 0 2px 12px;font-family:Arial,Helvetica,sans-serif;font-size:21px;line-height:28px;font-weight:bold;color:#080e20;">Step 4: Running the store day to day</td></tr></table><p style="margin:0 0 16px 0;"><span style="font-weight:bold;color:#080e20;">Time:</span> This step never ends. Every week brings supplier orders, tracking, customer emails, returns and chargebacks, stock reorders and new ad creatives.</p><p style="margin:0 0 6px 0;"><span style="font-weight:bold;color:#080e20;">Costs and delays:</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;"><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">For US stores shipping to US customers, fulfillment usually takes 3 to 5 days.</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Online returns were an estimated 19.3% of ecommerce sales in 2025. Each one takes time and often involves return shipping.</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">&bull;</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">A chargeback costs the disputed amount plus a fee: $15 with Shopify Payments in the US.</td></tr></table><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 22px 0;"><tr><td bgcolor="#faf6ea" style="background-color:#faf6ea;border-left:4px solid #d4af37;border-radius:4px;padding:14px 18px;font-family:Arial,Helvetica,sans-serif;font-size:17px;line-height:26px;color:#1d2233;">Reply and tell me which part of this list you'd most like off your plate.</td></tr></table><p style="margin:0 0 24px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Best,<br><span style="font-weight:bold;color:#080e20;">{{rep_name}}</span><br><span style="color:#5b6070;font-size:14px;letter-spacing:1px;text-transform:uppercase;">The Ecom Syndicate</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 0 0;border:1px solid #d4af37;border-radius:10px;border-collapse:separate;"><tr><td bgcolor="#080e20" style="background-color:#080e20;border-radius:8px;padding:0;"><table role="presentation" class="tally" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td colspan="3" style="padding:18px 22px 8px 22px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#d4af37;">Running total so far (Doing it yourself)</td></tr><tr class="hdr"><td class="c-step" width="33%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-left:22px;width:33%;">Step</td><td class="c-money" width="38%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);width:38%;">Money</td><td class="c-time" width="29%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-right:22px;width:29%;">Time</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 1, Product and samples</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span><span class="nw">$15–$150</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>2–4 weeks</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 2, Store setup</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span>$5,000 + $29–$39/mo + apps</td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>A few days</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 3, First month of ads</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span><span class="nw">About $8,000</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>About 4 weeks</td></tr><tr class="newest" bgcolor="#16213f"><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-left:22px;">Step 4, Running the store</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span>Returns + chargeback fees</td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>Weekly,&nbsp;ongoing</td></tr><tr class="tot"><td class="c-step" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-left:22px;">Total</td><td class="c-money" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span><span class="nw">About <span class="nw">$13,050–$13,200</span></span> + returns and chargebacks</td><td class="c-time" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span><span class="nw">About 6–9 weeks</span>, then weekly</td></tr><tr><td colspan="3" style="padding:0 22px 16px 22px;"><div style="border-top:1px solid rgba(212,175,55,.25);padding-top:10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#b0b8cc;font-style:italic;">Holding stock? Add $1,000 or more for a first bulk order.</div></td></tr></table></td></tr></table>
  </td></tr>
  <tr><td class="px" bgcolor="#f7f5ef" style="background-color:#f7f5ef;border-top:1px solid #e6e1d2;padding:18px 36px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#5b6070;text-align:center;">Don't want these emails? Reply "<a href="{{unsubscribe_url}}" style="color:#5b6070;text-decoration:underline;">unsubscribe</a>" and we'll remove you from our list.<br><span style="color:#7a7f8c;">The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139</span></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
$esy$),
  ('cold_lead', 5, 25, $esy$Cold lead sequence 5/5$esy$, $esy$The full cost of doing it yourself, {{first_name}}$esy$, $esy$Your full DIY tally in money and time, and the done-for-you option.$esy$, $esy$Hi {{first_name}},

Here's a recap of the 4 steps to build an ecommerce business yourself:

1. Choosing a product and a supplier
2. Designing and setting up your store
3. Getting traffic with ads
4. Running the store day to day

Your choice:

Do it yourself: You pay these costs and put in the hours.

Done for you: Our team does it all, from sourcing products to building your store and scaling it with ads. You own the store and pay your own ad spend. Already have a store? We help you grow it.

Reply "done for you" or "diy" and I'll send the next step.

Best,
{{rep_name}}
The Ecom Syndicate

Full total (Doing it yourself)
Step 1, Product and samples: $15–$150, 2–4 weeks
Step 2, Store setup: $5,000 + $29–$39/mo + apps, A few days
Step 3, First month of ads: About $8,000, About 4 weeks
Step 4, Running the store: Returns + chargeback fees, Weekly, ongoing
Your first month: About $13,050–$13,200 + returns and chargebacks, About 6–9 weeks, then weekly
Holding stock? Add $1,000 or more for a first bulk order.

--
Don't want these emails? Reply "unsubscribe" and we'll remove you from our list.
{{unsubscribe_url}}
The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139
$esy$, $esy$<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>The full cost of doing it yourself, {{first_name}}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style>
  body, table, td, p { -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
  table, td { mso-table-lspace:0pt; mso-table-rspace:0pt; border-collapse:collapse; }
  img { border:0; outline:none; text-decoration:none; }
  @media only screen and (max-width:620px) {
    .wrap { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .hpx { padding-left:20px !important; padding-right:20px !important; }
    .tally tr { display:block !important; }
    .tally td.c-step, .tally td.c-money, .tally td.c-time { display:block !important; width:auto !important; padding-left:18px !important; padding-right:18px !important; }
    .tally td.c-step { padding-top:12px !important; padding-bottom:2px !important; }
    .tally td.c-money { padding-top:0 !important; padding-bottom:0 !important; }
    .tally td.c-time { padding-top:0 !important; padding-bottom:10px !important; }
    .tally td[colspan] { display:block !important; }
  }
  .m-lab { display:none; }
  .nw { white-space:nowrap; }
  @media only screen and (max-width:620px) {
    .m-lab { display:inline !important; color:#b0b8cc !important; font-size:12px !important; font-weight:bold !important; letter-spacing:1px; text-transform:uppercase; }
    .tally tr.hdr { display:none !important; }
    .tally tr.tot td { border-top:0 !important; }
    .tally tr.tot td.c-step { border-top:2px solid #d4af37 !important; }
    .ttl { letter-spacing:1px !important; font-size:14px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#f1efe8;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Your full DIY tally in money and time, and the done-for-you option.&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1efe8" style="background-color:#f1efe8;">
<tr><td align="center" style="padding:24px 10px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background-color:#ffffff;border-radius:10px;overflow:hidden;">
  <tr><td bgcolor="#080e20" class="hpx" style="background-color:#080e20;padding:22px 36px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td valign="middle" width="6" style="width:6px;background-color:#d4af37;font-size:1px;line-height:1px;">&nbsp;</td>
      <td valign="middle" style="padding-left:12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;color:#f6f4ee;">The Ecom Syndicate</td>
    </tr></table>
  </td></tr>
  <tr><td bgcolor="#d4af37" height="4" style="background-color:#d4af37;height:4px;font-size:1px;line-height:4px;">&nbsp;</td></tr>
  <tr><td class="px" bgcolor="#ffffff" style="background-color:#ffffff;padding:32px 36px 30px 36px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:26px;color:#1d2233;">
<p style="margin:0 0 16px 0;">Hi {{first_name}},</p><p style="margin:0 0 16px 0;">Here's a recap of the 4 steps to build an ecommerce business yourself:</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;"><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">1.</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Choosing a product and a supplier</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">2.</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Designing and setting up your store</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">3.</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Getting traffic with ads</td></tr><tr><td valign="top" width="22" style="width:22px;padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#d4af37;font-weight:bold;">4.</td><td valign="top" style="padding:3px 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Running the store day to day</td></tr></table><p style="margin:0 0 10px 0;"><span style="font-weight:bold;color:#080e20;letter-spacing:.5px;">Your choice:</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 12px 0;"><tr><td bgcolor="#f4f4f2" style="background-color:#f4f4f2;border:1px solid #d9d7cf;border-radius:8px;padding:16px 18px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:25px;color:#1d2233;"><span style="font-weight:bold;color:#080e20;">Do it yourself:</span> You pay these costs and put in the hours.</td></tr></table><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 12px 0;"><tr><td bgcolor="#080e20" style="background-color:#080e20;border:1px solid #d4af37;border-radius:8px;padding:16px 18px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:25px;color:#f6f4ee;"><span style="font-weight:bold;color:#d4af37;">Done for you:</span> Our team does it all, from sourcing products to building your store and scaling it with ads. You own the store and pay your own ad spend. Already have a store? We help you grow it.</td></tr></table><div style="height:6px;line-height:6px;font-size:1px;">&nbsp;</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 22px 0;"><tr><td bgcolor="#faf6ea" style="background-color:#faf6ea;border-left:4px solid #d4af37;border-radius:4px;padding:14px 18px;font-family:Arial,Helvetica,sans-serif;font-size:17px;line-height:26px;color:#1d2233;">Reply "<span style="color:#080e20;font-weight:bold;">done for you</span>" or "<span style="color:#080e20;font-weight:bold;">diy</span>" and I'll send the next step.</td></tr></table><p style="margin:0 0 24px 0;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1d2233;">Best,<br><span style="font-weight:bold;color:#080e20;">{{rep_name}}</span><br><span style="color:#5b6070;font-size:14px;letter-spacing:1px;text-transform:uppercase;">The Ecom Syndicate</span></p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 0 0;border:3px solid #d4af37;border-radius:10px;border-collapse:separate;"><tr><td bgcolor="#080e20" style="background-color:#080e20;border-radius:8px;padding:0;"><table role="presentation" class="tally" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td colspan="3" bgcolor="#d4af37" style="background-color:#d4af37;padding:12px 22px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:22px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#080e20;"><span class="ttl nw">Full total (Doing it yourself)</span></td></tr><tr class="hdr"><td class="c-step" width="33%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-left:22px;width:33%;">Step</td><td class="c-money" width="38%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);width:38%;">Money</td><td class="c-time" width="29%" valign="bottom" style="padding:6px 22px 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#b0b8cc;border-bottom:1px solid rgba(212,175,55,.35);padding-right:22px;width:29%;">Time</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 1, Product and samples</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span><span class="nw">$15–$150</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>2–4 weeks</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 2, Store setup</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span>$5,000 + $29–$39/mo + apps</td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>A few days</td></tr><tr class=""><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-left:22px;">Step 3, First month of ads</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;"><span class="m-lab">Money:&nbsp;</span><span class="nw">About $8,000</span></td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f6f4ee;font-weight:normal;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>About 4 weeks</td></tr><tr class="newest" bgcolor="#16213f"><td class="c-step" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-left:22px;">Step 4, Running the store</td><td class="c-money" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span>Returns + chargeback fees</td><td class="c-time" valign="top" style="padding:9px 14px 9px 0;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px;color:#f0d06e;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span>Weekly,&nbsp;ongoing</td></tr><tr class="tot"><td class="c-step" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-left:22px;">Your first month</td><td class="c-money" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:22px;color:#f6f4ee;font-weight:bold;"><span class="m-lab">Money:&nbsp;</span><span class="nw">About <span class="nw">$13,050–$13,200</span></span> + returns and chargebacks</td><td class="c-time" valign="top" style="padding:12px 14px 12px 0;border-top:2px solid #d4af37;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:22px;color:#f6f4ee;font-weight:bold;padding-right:22px;"><span class="m-lab">Time:&nbsp;</span><span class="nw">About 6–9 weeks</span>, then weekly</td></tr><tr><td colspan="3" style="padding:0 22px 16px 22px;"><div style="border-top:1px solid rgba(212,175,55,.25);padding-top:10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#b0b8cc;font-style:italic;">Holding stock? Add $1,000 or more for a first bulk order.</div></td></tr></table></td></tr></table>
  </td></tr>
  <tr><td class="px" bgcolor="#f7f5ef" style="background-color:#f7f5ef;border-top:1px solid #e6e1d2;padding:18px 36px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#5b6070;text-align:center;">Don't want these emails? Reply "<a href="{{unsubscribe_url}}" style="color:#5b6070;text-decoration:underline;">unsubscribe</a>" and we'll remove you from our list.<br><span style="color:#7a7f8c;">The Ecom Syndicate · Nivra LLC · 407 Lincoln Rd Suite 6H PMB 1638, Miami Beach, FL 33139</span></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>
$esy$)
on conflict (sequence_key, step) do update set send_day = excluded.send_day, name = excluded.name, subject = excluded.subject,
  preview_text = excluded.preview_text, body_text = excluded.body_text, body_html = excluded.body_html, updated_at = now();

-- Lead's usable email (first valid address), lowercased.
create or replace function public.esy_contact_email(p_contact_id bigint)
returns text language sql stable security definer set search_path to '' as $f$
  select lower(trim(e->>'email'))
    from public.contacts c, jsonb_array_elements(coalesce(c.email_jsonb, '[]'::jsonb)) e
   where c.id = p_contact_id and trim(e->>'email') ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$'
   limit 1
$f$;

create or replace function public.esy_is_unsubscribed(p_contact_id bigint)
returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (
    select 1 from public.email_unsubscribes u
     where u.contact_id = p_contact_id
        or lower(u.email) in (select lower(trim(e->>'email')) from public.contacts c,
                               jsonb_array_elements(coalesce(c.email_jsonb, '[]'::jsonb)) e where c.id = p_contact_id))
$f$;

create or replace function public.esy_cold_seq_stop(p_contact_id bigint, p_reason text)
returns void language sql security definer set search_path to '' as $f$
  update public.email_sequence_enrollments
     set status = 'stopped', stop_reason = p_reason, stopped_at = now(), updated_at = now()
   where contact_id = p_contact_id and status = 'active'
$f$;

-- Enroll one lead (returns the enrollment id, or null when skipped). Never enrolls twice, never without an email,
-- never an unsubscribed lead, never a DNC / non-cold lead.
create or replace function public.esy_cold_seq_enroll(p_contact_id bigint, p_source text default 'turned_cold')
returns bigint language plpgsql security definer set search_path to '' as $f$
declare v_id bigint; v_status text;
begin
  select status into v_status from public.contacts where id = p_contact_id;
  if v_status is distinct from 'cold' then return null; end if;
  if public.esy_contact_email(p_contact_id) is null then return null; end if;
  if public.esy_is_unsubscribed(p_contact_id) then return null; end if;
  insert into public.email_sequence_enrollments (sequence_key, contact_id, source)
    values ('cold_lead', p_contact_id, p_source)
    on conflict (sequence_key, contact_id) do nothing
    returning id into v_id;
  return v_id;
end $f$;

-- contacts: anything -> cold enrolls (Day 0 = now); cold -> anything else stops the sequence.
create or replace function public.esy_cold_seq_on_status()
returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  begin
    if new.status = 'cold' and old.status is distinct from 'cold' then
      perform public.esy_cold_seq_enroll(new.id, 'turned_cold');
    elsif old.status = 'cold' and new.status is distinct from 'cold' then
      perform public.esy_cold_seq_stop(new.id, 'not_cold');
    end if;
  exception when others then
    raise warning 'esy_cold_seq_on_status failed for contact %: %', new.id, sqlerrm;
  end;
  return null;
end $f$;
drop trigger if exists "96_cold_lead_sequence" on public.contacts;
create trigger "96_cold_lead_sequence" after update of status on public.contacts
  for each row execute function public.esy_cold_seq_on_status();

-- email_replies (every reply a lead sends that reaches email-inbound): label the reply note with what it answered,
-- stop the cold sequence, and raise the temperature (cold -> warm, warm -> hot, hot stays). An "unsubscribe" reply
-- only adds the note and marks the lead unsubscribed (no temperature change). Ernest, Dec 9 2026.
create or replace function public.esy_cold_seq_on_reply()
returns trigger language plpgsql security definer set search_path to '' as $f$
declare
  v_enr public.email_sequence_enrollments;
  v_sent record;
  v_step int; v_subject text; v_unsub boolean; v_label text; v_email text; v_txt text;
  v_old text; v_new text; v_is_seq boolean := false;
begin
  begin
    if new.contact_id is null then return null; end if;
    select c.status into v_old from public.contacts c where c.id = new.contact_id;

    -- What did they answer?
    if new.email_sent_id is not null then
      select es.id, es.subject, es.template_name into v_sent from public.emails_sent es where es.id = new.email_sent_id;
    end if;
    select e.* into v_enr from public.email_sequence_enrollments e
     where e.contact_id = new.contact_id and e.sequence_key = 'cold_lead';
    if v_enr.id is not null then
      if new.email_sent_id is not null then
        select s.step into v_step from public.email_sequence_sends s
         where s.email_sent_id = new.email_sent_id and s.enrollment_id = v_enr.id;
      end if;
      if v_step is not null then
        v_is_seq := true;
      elsif v_enr.status = 'active' and v_enr.last_step_sent > 0 and new.email_sent_id is null then
        v_is_seq := true; v_step := v_enr.last_step_sent;
      end if;
      if v_step is not null then
        select st.subject into v_subject from public.email_sequence_steps st
         where st.sequence_key = 'cold_lead' and st.step = v_step;
      end if;
    end if;

    -- Unsubscribe request? (ignore our own footer line if it was quoted back)
    v_txt := regexp_replace(coalesce(new.text_body, ''), 'Don.t want these emails\?[^\n]*', '', 'gi');
    v_txt := regexp_replace(v_txt, 'https?://\S+', '', 'gi');
    v_unsub := v_txt ~* 'unsubscribe' or coalesce(new.subject, '') ~* 'unsubscribe';

    if v_unsub then
      v_email := lower(coalesce(nullif(new.from_email, ''), public.esy_contact_email(new.contact_id)));
      if v_email is not null then
        insert into public.email_unsubscribes (email, contact_id, enrollment_id, source)
          values (v_email, new.contact_id, v_enr.id, 'reply')
          on conflict ((lower(email))) do nothing;
      end if;
      perform public.esy_cold_seq_stop(new.contact_id, 'unsubscribed');
    else
      perform public.esy_cold_seq_stop(new.contact_id, 'replied');
    end if;

    -- Temperature: cold -> warm, warm -> hot, hot stays hot; never on an unsubscribe; DNC and others untouched.
    v_new := case when v_unsub then v_old
                  when v_old = 'cold' then 'warm'
                  when v_old = 'warm' then 'hot'
                  else v_old end;

    v_label := case when v_is_seq
        then '**📬 Cold-lead sequence reply** · answered '
             || coalesce('Email ' || v_step || '/5 "' || coalesce(v_sent.subject, v_subject) || '"', 'a cold-lead sequence email')
        else '**📬 Lead replied** · answered '
             || coalesce('"' || v_sent.subject || '"' || coalesce(' (template: ' || v_sent.template_name || ')', '') || ' Ref E' || v_sent.id,
                         'an email (could not tell which)')
      end
      || case when v_unsub then ' · **Unsubscribe request: marked unsubscribed, temperature unchanged'
                                  || coalesce(' (' || v_old || ')', '') || '**'
              when v_new is distinct from v_old then ' · Temperature ' || initcap(v_old) || ' → **' || initcap(v_new) || '**'
              else '' end
      || case when v_enr.id is not null and v_enr.status = 'active' then ' · Cold-lead sequence stopped' else '' end;

    if new.note_id is not null then
      update public.contact_notes set text = v_label || E'\n\n' || text where id = new.note_id;
    else
      insert into public.contact_notes (contact_id, text, date, status, sales_id)
        values (new.contact_id, v_label || E'\n\n' || coalesce(new.text_body, ''), coalesce(new.received_at, now()), v_old, null);
    end if;

    if v_new is distinct from v_old then
      update public.contacts set status = v_new where id = new.contact_id;
    end if;
  exception when others then
    raise warning 'esy_cold_seq_on_reply failed for reply %: %', new.id, sqlerrm;
  end;
  return null;
end $f$;
drop trigger if exists "20_cold_lead_sequence_reply" on public.email_replies;
create trigger "20_cold_lead_sequence_reply" after insert on public.email_replies
  for each row execute function public.esy_cold_seq_on_reply();

-- One-click unsubscribe (called by the email-unsubscribe Edge Function with the token from {{unsubscribe_url}}).
create or replace function public.esy_cold_seq_unsubscribe(p_token text)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare v_enr public.email_sequence_enrollments; v_n int := 0; r record;
begin
  select * into v_enr from public.email_sequence_enrollments where unsubscribe_token = p_token;
  if v_enr.id is null then return jsonb_build_object('ok', false); end if;
  for r in select distinct lower(trim(e->>'email')) em from public.contacts c,
           jsonb_array_elements(coalesce(c.email_jsonb, '[]'::jsonb)) e
           where c.id = v_enr.contact_id and coalesce(trim(e->>'email'), '') <> '' loop
    insert into public.email_unsubscribes (email, contact_id, enrollment_id, source)
      values (r.em, v_enr.contact_id, v_enr.id, 'link') on conflict ((lower(email))) do nothing;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    insert into public.email_unsubscribes (email, contact_id, enrollment_id, source)
      values ('contact-' || v_enr.contact_id || '@unknown.invalid', v_enr.contact_id, v_enr.id, 'link') on conflict ((lower(email))) do nothing;
  end if;
  if v_enr.status = 'active' then
    perform public.esy_cold_seq_stop(v_enr.contact_id, 'unsubscribed');
    insert into public.contact_notes (contact_id, text, date, status, sales_id)
      select c.id, '**🚫 Unsubscribed** from the cold-lead email sequence (clicked the unsubscribe link). The sequence is stopped and will never email this lead again.',
             now(), c.status, null from public.contacts c where c.id = v_enr.contact_id;
  end if;
  return jsonb_build_object('ok', true, 'contact_id', v_enr.contact_id);
end $f$;

-- Due steps: the next step of every active enrollment whose day (Day 0 + send_day, New York date) has come.
create or replace function public.esy_cold_seq_due(p_limit integer default 50)
returns table (enrollment_id bigint, contact_id bigint, step integer, unsubscribe_token text, cold_at timestamptz)
language sql stable security definer set search_path to '' as $f$
  select e.id, e.contact_id, s.step, e.unsubscribe_token, e.cold_at
    from public.email_sequence_enrollments e
    join public.email_sequence_steps s on s.sequence_key = e.sequence_key and s.step = e.last_step_sent + 1 and s.active
   where e.status = 'active'
     and e.day0_date + s.send_day <= (now() at time zone 'America/New_York')::date
   order by e.day0_date, e.id
   limit p_limit
$f$;

-- pg_cron kick: runs at 14:00 and 15:00 UTC, posts only in the 10 AM New York hour (works across DST).
create or replace function public.esy_cold_seq_kick(p_force boolean default false)
returns void language plpgsql security definer set search_path to '' as $f$
declare v_secret text;
begin
  if not p_force and extract(hour from (now() at time zone 'America/New_York')) <> 10 then return; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cold_sequence_cron_secret' limit 1;
  if v_secret is null then raise warning 'cold_sequence_cron_secret missing'; return; end if;
  perform net.http_post(
    url := 'https://jgujrubjdittbgjwzhwn.supabase.co/functions/v1/cold-sequence-send',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('source', 'cron'),
    timeout_milliseconds := 120000);
end $f$;

revoke all on function public.esy_cold_seq_enroll(bigint, text), public.esy_cold_seq_stop(bigint, text),
  public.esy_cold_seq_unsubscribe(text), public.esy_cold_seq_due(integer), public.esy_cold_seq_kick(boolean),
  public.esy_contact_email(bigint), public.esy_is_unsubscribed(bigint) from public, anon, authenticated;
grant execute on function public.esy_cold_seq_enroll(bigint, text), public.esy_cold_seq_stop(bigint, text),
  public.esy_cold_seq_unsubscribe(text), public.esy_cold_seq_due(integer), public.esy_cold_seq_kick(boolean),
  public.esy_contact_email(bigint), public.esy_is_unsubscribed(bigint) to service_role;

-- The schedule itself is created separately (after the test passes):
--   select cron.schedule('esy-cold-lead-sequence', '0 14,15 * * *', 'select public.esy_cold_seq_kick()');
