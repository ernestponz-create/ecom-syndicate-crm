-- CDR ingest update (3 Dec 2026, ~12:52 PM ET): store FreePBX linkedid on pbx_calls.
-- James's push (now every 2 minutes) adds CSV columns linkedid and answered_ext at the end.
-- answered_ext is used only to set extension on inbound calls (in cdr-ingest); it is not stored.
-- Nothing here touches public.contacts (no column, grant or policy change).
alter table public.pbx_calls
  add column if not exists linkedid text;
comment on column public.pbx_calls.linkedid is
  'FreePBX CDR linkedid: the uniqueid of the first leg of the call. Used to group legs of the same call.';
