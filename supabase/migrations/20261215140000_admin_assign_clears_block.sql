-- Admin assignment clears that rep's "not called in time" claim block (Gavriel, 2026-12-15:
-- "when an admin assign a lead it should bypass the not going back to agent if not called rule";
-- chose "Clear that rep's block, but keep the 60-minute clock").
--
-- When an ADMIN changes contacts.sales_id to a rep, that rep's lead_claim_blocks row for that lead is
-- deleted, so the rep can claim the lead again later. The 60-minute call clock is untouched:
-- 94_sync_call_window still opens a fresh window, and if the rep does not log a call in time the lead
-- expires back to Unassigned and the rep is blocked again.
-- A rep assigning (to themselves or a colleague) never clears a block: the acting user is resolved from
-- auth.uid() -> sales.administrator (public.is_admin()), so a direct sales_id update by a rep cannot do it.

alter table public.lead_claims drop constraint if exists lead_claims_outcome_check;
alter table public.lead_claims
  add constraint lead_claims_outcome_check
  check (outcome in ('claimed', 'assigned', 'lost_race', 'expired', 'block_cleared'));

create or replace function public.esy_admin_assign_clears_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor bigint;
  v_deleted integer;
begin
  if new.sales_id is null then
    return null;
  end if;
  if old.sales_id is not distinct from new.sales_id then
    return null;
  end if;
  -- Only a signed-in admin. No JWT (cron expiry, service role, intake) => not admin.
  if not coalesce(public.is_admin(), false) then
    return null;
  end if;
  -- An admin assigning to themselves is not "assigning a lead to a rep".
  v_actor := public.current_sales_id();
  if v_actor is not distinct from new.sales_id then
    return null;
  end if;

  delete from public.lead_claim_blocks b
   where b.contact_id = new.id and b.sales_id = new.sales_id;
  get diagnostics v_deleted = row_count;

  if v_deleted > 0 then
    insert into public.lead_claims (contact_id, sales_id, actor_sales_id, outcome)
      values (new.id, new.sales_id, v_actor, 'block_cleared');
  end if;
  return null;
end;
$$;

revoke all on function public.esy_admin_assign_clears_block() from public, anon, authenticated;

drop trigger if exists "95_admin_assign_clears_block" on public.contacts;
create trigger "95_admin_assign_clears_block"
  after update of sales_id on public.contacts
  for each row execute function public.esy_admin_assign_clears_block();
