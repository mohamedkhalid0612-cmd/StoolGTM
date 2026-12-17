-- CR-018 phase F3 (WS-BE-2): the bell's read-mark guard learns the thirteenth and fourteenth kinds, `reply_needs_you` and `meeting_booked` (lib/contracts/notifications.ts NOTIFICATION_KINDS; code:
-- lib/server/notifications-service.ts, notifications-store.ts, lib/domain/notifications.ts). NOT APPLIED: written by a worker; the coordinator applies it only after a dry run and the owner's separate yes.
--
-- Why a new file: the function private.cr012_check_notification_owner() was created in 20261208030100_sec_cr012_notifications_guard.sql with a regular expression that lists the kinds of that day, and
-- replaced in 20261215050000_sec_cr015_bell_follow_up_guard.sql and again in 20261216010000_sec_cr016_bell_guard.sql (twelve kinds). A migration that was applied is never edited, so this file replaces the
-- function again (create or replace, same name, same signature, same trigger function oid, so the two triggers keep working) with the same body and two more kinds in the key pattern. Nothing else changes.
-- Until it is applied, marking a `reply_needs_you:<id>` or a `meeting_booked:<id>` item as read is refused by the database (23514) while the bell still lists the item: apply it with phase F3.
--
-- The guard, unchanged except for the key pattern:
--   both tables: a row whose person (user_id) has no ACTIVE membership in the row's organization (org_id); an UPDATE that moves a row to another person or organization.
--   reads:       an event key that is not `kind:uuid`: one of the FOURTEEN kinds of lib/contracts/notifications.ts (NOTIFICATION_KINDS), a colon, and a lower-case uuid, nothing before or after (the same
--                format as the contract's NotificationKey).
-- NOT checked here (code only, lib/server/notifications-service.ts): that the key's row exists in the same organization (a key from another organization is 404 and audited CROSS_ORG_ACCESS_DENIED before
-- anything is written), that the cursor only moves forward, the 30-day window, that a reply_needs_you key names a reply that is still HANDED_OVER and a meeting_booked key an outreach record that still has the
-- outcome MEETING. The rows the two new keys name live in public.replies and public.outreach_messages (deny-by-default tables, server only); this file does not touch those tables and creates no index
-- (replies_org_state_idx from 20261217030000_be_cr018_replies.sql serves the bell's read of handed-over replies). Neither key ever carries a contact's name, a reply text or a profile link: a key is `kind:uuid`.
-- When a kind is added to NOTIFICATION_KINDS, the list below changes in a NEW file in the same PR (tests/security/sql-policies-cr012.test.ts, sql-policies-cr015-bell.test.ts, sql-policies-cr016-bell.test.ts
-- and sql-policies-cr018-f3.test.ts compare).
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
       or v_row ->> 'event_key' !~ '^(research_finished|discovery_finished|discovery_failed|discovery_confirmed|import_finished|import_failed|hold_placed|hold_released|offer_selected|follow_up_due|linkedin_needs_person|linkedin_connection_accepted|reply_needs_you|meeting_booked):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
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
