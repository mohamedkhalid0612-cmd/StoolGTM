-- WS-SEC CR-012 (2/2): guard trigger on notification_cursors and notification_reads, defence in depth for server writes (kickoff decision 4,
-- plan 4.6, AC68). The service role bypasses RLS and application code can have a bug, so the database refuses, whoever writes:
--   both tables: a row whose person (user_id) has no ACTIVE membership in the row's organization (org_id): never joined, invited, removed, or
--                a member of another organization. Read state can only belong to a current member of that organization;
--                an UPDATE that moves a row to another person or organization (org_id and user_id never change).
--   reads:       an event key that is not `kind:uuid`: one of the nine kinds of lib/contracts/notifications.ts (NOTIFICATION_KINDS), a colon,
--                and a lower-case uuid, nothing before or after (the same format as the contract's NotificationKey).
-- NOT checked here (code only, lib/server/notifications-service.ts): that the key's row exists in the same organization (a key from another
-- organization is 404 and audited CROSS_ORG_ACCESS_DENIED before anything is written), that the cursor only moves forward (the store's update
-- is conditional on read_all_at < the new time), the 30-day window.
-- Reads through to_jsonb(new) and to_jsonb(old), so it compiles and runs whatever the BE column set is (an absent column is null).
-- If the BE tables are missing the function is still created and the triggers are attached later by re-running this file
-- (idempotent: create or replace, drop trigger if exists). SECURITY DEFINER with a fixed search_path (scan rule S9), not callable by API roles.
-- ASSUMPTION (coordinator): notification_cursors (org_id, user_id, read_all_at) and notification_reads (org_id, user_id, event_key, event_at,
-- read_at), as in 20261208010100_be_cr012_notifications.sql. When a kind is added to NOTIFICATION_KINDS, this list changes in the same PR
-- (tests/security/sql-policies-cr012.test.ts compares them).
-- Not applied by WS-SEC: applied to Supabase only after the owner's separate yes (kickoff, migration blocks).

create or replace function private.cr012_check_notification_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb;
begin
  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    if v_row ->> 'org_id' is distinct from v_old ->> 'org_id' or v_row ->> 'user_id' is distinct from v_old ->> 'user_id' then
      raise exception 'notification read state cannot move to another person or organization' using errcode = '23514';
    end if;
  end if;

  if v_row ->> 'org_id' is null or v_row ->> 'user_id' is null or not exists (
    select 1 from public.memberships m
    where m.org_id::text = v_row ->> 'org_id' and m.user_id::text = v_row ->> 'user_id' and m.status = 'active'
  ) then
    raise exception 'notification read state needs an active membership of that person in that organization' using errcode = '23514';
  end if;

  if tg_table_name = 'notification_reads' then
    if v_row ->> 'event_key' is null
       or v_row ->> 'event_key' !~ '^(research_finished|discovery_finished|discovery_failed|discovery_confirmed|import_finished|import_failed|hold_placed|hold_released|offer_selected):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'a notification key is kind:uuid with a known kind and a lower-case uuid' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.cr012_check_notification_owner() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.notification_cursors') is not null then
    drop trigger if exists notification_cursors_cr012_guard on public.notification_cursors;
    create trigger notification_cursors_cr012_guard
      before insert or update on public.notification_cursors
      for each row execute function private.cr012_check_notification_owner();
  end if;
  if to_regclass('public.notification_reads') is not null then
    drop trigger if exists notification_reads_cr012_guard on public.notification_reads;
    create trigger notification_reads_cr012_guard
      before insert or update on public.notification_reads
      for each row execute function private.cr012_check_notification_owner();
  end if;
end
$$;
