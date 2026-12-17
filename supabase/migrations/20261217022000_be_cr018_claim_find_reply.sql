-- CR-018 phase F2 (WS-BE-1), the claim function, third version. Replaces `public.linkedin_claim_task` of 20261215190000_be_cr016_claim_clock_fix.sql (and, before it, of
-- 20261215150000_be_cr016_linkedin_tables.sql), which are applied and NEVER edited: `create or replace` with the same signature, the same attributes (security invoker, `set search_path = ''`), the same
-- body and the same grants, except for the three places named below (WHAT CHANGES).
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after 20261217021000_be_cr018_settings_search_limits.sql (the three limit columns it reads) and after
-- 20261217020000_be_cr018_tasks_find_reply.sql (the kinds).
--
-- WHAT CHANGES. (0) A people search and a conversation read are handed out at most once (attempts >= 1 refuses them, as for a message): a lease that ran out ends them FAILED, and a new one is queued. (1) The limit of a FIND_CONTACTS task is search_daily (per calendar day of the settings' time zone) and search_hourly (per 60 minutes); the limit of a CHECK_REPLY task is reply_check_daily and it
-- has no hourly limit. The counts are per kind (`x.kind = t.kind`, as before), so a search never uses a message, request or connection-check place and the other way round; a rehearsal claim sets no
-- claimed_at and therefore counts nothing. The minimum gap still looks at the last claim of ANY kind, as before. (2) A task for a contact with do_not_contact, or a CHECK_REPLY for a contact whose
-- conversation is closed, is refused as TASK_TAKEN (the service cancels it at the next claim with a fixed code). Nothing else changes: the order of the reasons, the locks, the rehearsal and the attempts of the older kinds are as before.
-- NOT checked here (code only, text tests): that the function runs. The service (lib/server/companion-claim-service.ts) hands out the company name and the job titles of a search; the function never reads a
-- name, a link or a text. Idempotent: create or replace, and the revoke and the grant are restated.
-- ASSUMPTIONS (coordinator, please check): linkedin_settings has search_daily, search_hourly and reply_check_daily (20261217021000); outreach_contacts has do_not_contact and thread_closed_at (20261217010000).

create or replace function public.linkedin_claim_task(
  p_org_id uuid,
  p_task_id uuid,
  p_device_id uuid,
  p_rehearse boolean,
  p_now timestamptz,
  p_lease_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  s public.linkedin_settings%rowtype;
  t public.linkedin_tasks%rowtype;
  v_day_start timestamptz;
  v_day_limit integer;
  v_hour_limit integer;
  v_day_count integer;
  v_hour_count integer;
  v_week_count integer;
  v_last timestamptz;
begin
  select * into s from public.linkedin_settings where org_id = p_org_id for update;
  if not found or not s.enabled then
    return jsonb_build_object('ok', false, 'reason', 'DISABLED');
  end if;
  if s.kill_switch then
    return jsonb_build_object('ok', false, 'reason', 'KILL_SWITCH');
  end if;
  if s.paused then
    return jsonb_build_object('ok', false, 'reason', 'PAUSED');
  end if;
  if not exists (select 1 from public.companion_devices d where d.id = p_device_id and d.org_id = p_org_id and d.revoked_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'DEVICE_REVOKED');
  end if;
  if exists (select 1 from public.linkedin_tasks x where x.org_id = p_org_id and x.device_id = p_device_id and x.state = 'CLAIMED') then
    return jsonb_build_object('ok', false, 'reason', 'DEVICE_BUSY');
  end if;

  select * into t from public.linkedin_tasks where id = p_task_id and org_id = p_org_id for update;
  -- CR-018 phase F2: a people search and a conversation read are, like a message, never handed out a second time (a lease that ran out ends them FAILED; the system or a person queues a new one)
  if not found or t.state <> 'QUEUED' or (t.kind in ('MESSAGE', 'FIND_CONTACTS', 'CHECK_REPLY') and t.attempts >= 1) or (not p_rehearse and t.attempts >= 2) then
    return jsonb_build_object('ok', false, 'reason', 'TASK_TAKEN');
  end if;
  if t.kind = 'MESSAGE' and not exists (
    select 1 from public.outreach_contacts c where c.id = t.contact_id and c.org_id = p_org_id and c.connection_state = 'CONNECTED'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'TASK_TAKEN'); -- the contact is no longer connected: the service cancels the task at the next claim
  end if;
  -- >>> CR-018 phase F2: nothing is handed out for a person who asked to be left alone, nor a conversation read for a closed conversation (the service cancels the task at the next claim)
  if t.kind <> 'FIND_CONTACTS' and exists (
    select 1 from public.outreach_contacts c
    where c.id = t.contact_id and c.org_id = p_org_id and (c.do_not_contact or (t.kind = 'CHECK_REPLY' and c.thread_closed_at is not null))
  ) then
    return jsonb_build_object('ok', false, 'reason', 'TASK_TAKEN');
  end if;
  -- <<< CR-018 phase F2

  -- the day is the calendar day in the settings' time zone
  v_day_start := date_trunc('day', p_now at time zone s.timezone) at time zone s.timezone;
  -- CR-018 phase F2: a people search counts to search_daily and search_hourly, a conversation read to reply_check_daily (no hourly limit), and none of them shares a counter with another kind
  v_day_limit := case t.kind when 'CONNECT' then s.connect_daily when 'MESSAGE' then s.message_daily when 'FIND_CONTACTS' then s.search_daily when 'CHECK_REPLY' then s.reply_check_daily else s.check_daily end;
  v_hour_limit := case t.kind when 'CONNECT' then s.connect_hourly when 'MESSAGE' then s.message_hourly when 'FIND_CONTACTS' then s.search_hourly else null end;

  -- every recorded claim counts, also one stamped later than p_now (a request that started earlier but took the lock later)
  select count(*) into v_day_count from public.linkedin_tasks x
    where x.org_id = p_org_id and x.kind = t.kind and x.claimed_at is not null and x.claimed_at >= v_day_start;
  if v_day_count >= v_day_limit then
    return jsonb_build_object('ok', false, 'reason', 'DAILY_LIMIT');
  end if;
  if t.kind = 'CONNECT' then
    select count(*) into v_week_count from public.linkedin_tasks x
      where x.org_id = p_org_id and x.kind = 'CONNECT' and x.claimed_at is not null and x.claimed_at > p_now - interval '7 days';
    if v_week_count >= s.connect_weekly then
      return jsonb_build_object('ok', false, 'reason', 'DAILY_LIMIT'); -- the weekly cap is reported as the larger daily one
    end if;
  end if;
  if v_hour_limit is not null then
    select count(*) into v_hour_count from public.linkedin_tasks x
      where x.org_id = p_org_id and x.kind = t.kind and x.claimed_at is not null and x.claimed_at > p_now - interval '60 minutes';
    if v_hour_count >= v_hour_limit then
      return jsonb_build_object('ok', false, 'reason', 'HOURLY_LIMIT');
    end if;
  end if;
  -- the last claim of ANY time, also one stamped later than p_now: such a claim holds this one back (p_now < v_last + gap)
  select max(x.claimed_at) into v_last from public.linkedin_tasks x where x.org_id = p_org_id and x.claimed_at is not null;
  if v_last is not null and p_now < v_last + make_interval(mins => s.min_gap_minutes) then
    return jsonb_build_object('ok', false, 'reason', 'MIN_GAP');
  end if;

  if p_rehearse then
    update public.linkedin_tasks
      set state = 'CLAIMED', device_id = p_device_id, lease_expires_at = p_now + make_interval(secs => p_lease_seconds), rehearsed_at = p_now
      where id = t.id
      returning * into t;
  else
    update public.linkedin_tasks
      set state = 'CLAIMED', device_id = p_device_id, lease_expires_at = p_now + make_interval(secs => p_lease_seconds), claimed_at = p_now, attempts = t.attempts + 1, rehearsed_at = null
      where id = t.id
      returning * into t;
  end if;
  return jsonb_build_object('ok', true, 'task', to_jsonb(t));
end;
$$;

revoke all on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) to service_role;
