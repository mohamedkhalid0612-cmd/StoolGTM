-- WS-SEC CR-012 (1/2): grants for notification_cursors and notification_reads (CR-012 kickoff decision 4, plan 4.6, AC68).
-- Rule: users have NO access to either table, not even SELECT: no grant to anon or authenticated, and no policy (the BE migration enables RLS
-- and adds none). The read state is personal: if a member could read the table they would learn what a teammate looked at and when; if they
-- could write it they could mark a teammate's bell as read or plant a cursor far in the future. The server reaches both tables with the
-- service role, ALWAYS filtered by the signed-in user id and organization id from the session (lib/server/notifications-store.ts).
-- Service role, least privilege:
--   notification_cursors: SELECT, INSERT, UPDATE. The cursor is created once and moved forward; there is no DELETE (the row goes only with its
--                         organization or user, by cascade, which runs as the table owner).
--   notification_reads:   SELECT, INSERT, UPDATE, DELETE. A mark is written or refreshed (upsert) and "mark all as read" deletes the marks at or
--                         before the cursor.
-- No TRUNCATE, REFERENCES or TRIGGER for anyone.
-- ASSUMPTION (coordinator): the BE tables are named notification_cursors and notification_reads with the kickoff columns (decision 4). Each block
-- checks to_regclass first and the file is idempotent (REVOKE and GRANT can be re-run). Re-apply after the BE migration if this ran earlier.
-- Not applied by WS-SEC: applied to Supabase only after the owner's separate yes (kickoff, migration blocks).

do $$
begin
  if to_regclass('public.notification_cursors') is not null then
    revoke all on public.notification_cursors from anon;
    revoke all on public.notification_cursors from authenticated;
    revoke all on public.notification_cursors from service_role;
    grant select, insert, update on public.notification_cursors to service_role;
    comment on table public.notification_cursors is 'CR-012 (WS-SEC): "mark all as read" cursor per person; forward only. NO user access (no grant, no policy); server only (service role, filtered by user and organization). Guard trigger private.cr012_check_notification_owner().';
  end if;
  if to_regclass('public.notification_reads') is not null then
    revoke all on public.notification_reads from anon;
    revoke all on public.notification_reads from authenticated;
    revoke all on public.notification_reads from service_role;
    grant select, insert, update, delete on public.notification_reads to service_role;
    comment on table public.notification_reads is 'CR-012 (WS-SEC): events a person marked as read (kind:uuid and the event time). NO user access (no grant, no policy); server only (service role, filtered by user and organization). Guard trigger private.cr012_check_notification_owner().';
  end if;
end
$$;
