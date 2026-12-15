-- CR-015 phase B (1/1): the bell's read-mark guard learns the tenth kind, `follow_up_due` (project-docs/cr015-kickoff.md decision 7 and "Phase B design" item 2;
-- lib/contracts/notifications.ts NOTIFICATION_KINDS). NOT APPLIED: written by WS-BE; the coordinator applies it only after the owner's separate yes (dry run first).
--
-- Why a new file: the function private.cr012_check_notification_owner() was created in 20261208030100_sec_cr012_notifications_guard.sql with a regular expression that lists
-- the nine kinds of that day. A migration that was applied is never edited, so this file replaces the function (create or replace, same name, same signature, same
-- trigger function oid, so the two triggers keep working) with the same body and one more kind in the key pattern. Nothing else changes.
-- Until it is applied, marking a `follow_up_due:<id>` item as read is refused by the database (23514) while the bell still lists the item: apply it before phase B is used.
--
-- The guard, unchanged except for the key pattern:
--   both tables: a row whose person (user_id) has no ACTIVE membership in the row's organization (org_id); an UPDATE that moves a row to another person or organization.
--   reads:       an event key that is not `kind:uuid`: one of the TEN kinds of lib/contracts/notifications.ts (NOTIFICATION_KINDS), a colon, and a lower-case uuid,
--                nothing before or after (the same format as the contract's NotificationKey).
-- NOT checked here (code only, lib/server/notifications-service.ts): that the key's row exists in the same organization (a key from another organization is 404 and audited
-- CROSS_ORG_ACCESS_DENIED before anything is written), that the cursor only moves forward, the 30-day window, and that a follow_up_due key names a message that is due.
-- The row a follow_up_due key names lives in public.outreach_messages (deny-by-default table, server only); this file does not touch that table and creates no index:
-- outreach_messages_org_follow_up_idx (org_id, follow_up_on) where outcome is null, from 20261215010000_be_cr015_outreach_messages.sql, already serves the bell's read.
-- When a kind is added to NOTIFICATION_KINDS, the list below changes in a NEW file in the same PR (tests/security/sql-policies-cr012.test.ts and sql-policies-cr015-bell.test.ts compare).
-- SECURITY DEFINER with a fixed empty search_path (scan rule S9), not callable by API roles. Idempotent: create or replace, drop trigger if exists, safe when the tables are missing.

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
       or v_row ->> 'event_key' !~ '^(research_finished|discovery_finished|discovery_failed|discovery_confirmed|import_finished|import_failed|hold_placed|hold_released|offer_selected|follow_up_due):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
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
