-- record_call_outcome: allow outcomes with no PBX call id (Log call form). Only the credit line changes; same signature, same Shabbat guard, same grants.
CREATE OR REPLACE FUNCTION public.record_call_outcome(p_contact_id bigint, p_outcome text, p_call_uniqueid text DEFAULT NULL::text, p_meeting_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_callback_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_note text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  v_me bigint := public.current_sales_id();
  v_admin boolean := public.is_admin();
  v_id bigint;
  v_task bigint;
  v_deals bigint[];
  v_name text;
  v_call record;
  v_credit bigint;
BEGIN
  IF public.crm_is_locked() THEN RAISE EXCEPTION 'CRM_CLOSED_FOR_SHABBAT' USING ERRCODE = 'P0001'; END IF;
  if v_me is null then raise exception 'not signed in'; end if;
  if not public.esy_call_reports_on() and not v_admin then
    raise exception 'Call outcomes are not switched on yet';
  end if;
  if p_outcome not in ('booked','not_interested','call_back','wrong_number') then
    raise exception 'unknown outcome %', p_outcome;
  end if;
  if p_outcome = 'booked' and p_meeting_at is null then
    raise exception 'Booked needs the meeting date and time';
  end if;
  if not exists (select 1 from public.contacts where id = p_contact_id) then
    raise exception 'lead not found';
  end if;
  if p_call_uniqueid is not null then
    select p.uniqueid, p.started_at, p.extension into v_call
      from public.pbx_calls p
      join public.contact_phone_keys k on k.contact_id = p_contact_id and k.phone_key = p.dst_key
     where p.uniqueid = p_call_uniqueid
     order by (p.disposition = 'ANSWERED') desc limit 1;
    if v_call.uniqueid is null then raise exception 'that call is not to this lead'; end if;
    if not v_admin and public.call_ext_owner(v_call.extension, v_call.started_at) is distinct from v_me then
      raise exception 'that call was made from another extension';
    end if;
  end if;

  -- Credit the person who made the call (matters when an admin fills in the outcome for a rep's call).
  -- Fix (2026-12-14): reading v_call.* when no call id was given (a result logged by hand or right after a
  -- click-to-call) raised "record v_call is not assigned yet" (500), so outcomes without a PBX call id never saved.
  v_credit := v_me;
  if p_call_uniqueid is not null then
    v_credit := coalesce(public.call_ext_owner(v_call.extension, v_call.started_at), v_me);
  end if;

  select btrim(coalesce(first_name,'') || ' ' || coalesce(nullif(last_name,'-'),'')) into v_name
    from public.contacts where id = p_contact_id;

  if p_outcome = 'call_back' and p_callback_at is not null then
    insert into public.tasks (contact_id, type, text, due_date, sales_id)
    values (p_contact_id, 'call', 'Call back ' || coalesce(v_name, 'lead')
            || coalesce(' (' || nullif(btrim(p_note), '') || ')', ''), p_callback_at, v_credit)
    returning id into v_task;
  end if;

  if p_outcome = 'booked' then
    with u as (
      update public.deals d set stage = 'call-booked', updated_at = now()
       where p_contact_id = any(d.contact_ids) and d.archived_at is null and d.stage = 'new-lead'
      returning d.id)
    select array_agg(id) into v_deals from u;
  elsif p_outcome = 'not_interested' then
    with u as (
      update public.deals d set stage = 'lost', updated_at = now()
       where p_contact_id = any(d.contact_ids) and d.archived_at is null
         and d.stage not in ('won','live','lost')
      returning d.id)
    select array_agg(id) into v_deals from u;
  elsif p_outcome = 'wrong_number' then
    update public.contacts
       set phone_invalid = true,
           phone_invalid_reason = 'Wrong number (call outcome by '
             || coalesce((select btrim(first_name || ' ' || coalesce(last_name, '')) from public.sales where id = v_me), 'a rep') || ')',
           phone_invalid_at = now()
     where id = p_contact_id and phone_invalid is distinct from true;
  end if;

  insert into public.call_outcomes (contact_id, sales_id, call_uniqueid, outcome, meeting_at, callback_at,
                                    task_id, deal_ids, note, source)
  values (p_contact_id, v_credit, p_call_uniqueid, p_outcome, p_meeting_at, p_callback_at,
          v_task, v_deals, nullif(btrim(coalesce(p_note,'')), ''), case when v_admin then 'admin' else 'rep' end)
  returning id into v_id;
  return v_id;
end $function$;
