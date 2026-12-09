-- Every new lead starts WARM unless the insert sets a temperature explicitly
-- (Gavriel, 2026-12-09). Paths that omit status: manual "Add contact" in the CRM,
-- CSV import with a blank status, and contacts created from inbound email (postmark).
-- Default only; existing rows are not touched.
alter table public.contacts alter column status set default 'warm';
