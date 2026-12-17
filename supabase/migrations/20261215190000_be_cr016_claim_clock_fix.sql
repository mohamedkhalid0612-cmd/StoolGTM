-- CR-016 phase E1, the claim function, second version (WS-BE). Written by its author; the coordinator applies it after a dry run. Replaces `public.linkedin_claim_task` of
-- 20261215150000_be_cr016_linkedin_tables.sql, which is applied and is NEVER edited: `create or replace` with the same signature, the same body and the same attributes (security invoker,
-- `set search_path = ''`), the same grants, except for one rule.
--
-- WHY. The first version counted only the claims stamped at or before p_now (an upper bound on claimed_at in each of its four counts). Two claims of one organization run one after the other (the settings row is locked FOR UPDATE), but their `p_now`
-- is the time the REQUEST started, not the time it got the lock: a request that started earlier and took the lock later carries an EARLIER p_now than a claim already recorded (so do app
-- servers whose clocks are a few milliseconds apart). It did not see that claim and went past the limit: with a daily limit of 1 both claims were recorded (found by the live security tests of
-- tests/security/rls-cr016.test.ts, the independent review's LOW-10).
--
-- THE RULE NOW. Every recorded claim counts, also one stamped LATER than p_now: the day count (claimed_at >= the start of the day), the weekly connection count and the hourly count (claimed_at
-- after p_now minus 7 days / 60 minutes) have no upper bound, and the last claim for the minimum gap is the latest claim of any time (a claim stamped after p_now holds this one back: the gap
-- test `p_now < v_last + gap` is unchanged). Nothing else changes: the order of the reasons, the locks, the rehearsal and the attempts are as before.
--
-- NOT checked here (code only, text tests): that the function runs. Idempotent: create or replace, and the revoke and grant are restated.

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
  if not found or t.state <> 'QUEUED' or (t.kind = 'MESSAGE' and t.attempts >= 1) or (not p_rehearse and t.attempts >= 2) then
    return jsonb_build_object('ok', false, 'reason', 'TASK_TAKEN');
  end if;
  if t.kind = 'MESSAGE' and not exists (
    select 1 from public.outreach_contacts c where c.id = t.contact_id and c.org_id = p_org_id and c.connection_state = 'CONNECTED'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'TASK_TAKEN'); -- the contact is no longer connected: the service cancels the task at the next claim
  end if;

  -- the day is the calendar day in the settings' time zone
  v_day_start := date_trunc('day', p_now at time zone s.timezone) at time zone s.timezone;
  v_day_limit := case t.kind when 'CONNECT' then s.connect_daily when 'MESSAGE' then s.message_daily else s.check_daily end;
  v_hour_limit := case t.kind when 'CONNECT' then s.connect_hourly when 'MESSAGE' then s.message_hourly else null end;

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
