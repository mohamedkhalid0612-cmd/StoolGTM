-- CR-012 notifications, read state per person (WS-BE). New tables only; nothing existing is changed.
-- Contract: lib/contracts/notifications.ts. Rules: project-docs/cr012-kickoff.md decisions 3 and 4 (G4-2), AC68.
--   notification_cursors : one row per person and organization: "mark all as read" up to read_all_at. It only ever moves forward.
--   notification_reads   : the events a person marked as read one by one: the event key (kind:uuid) and the time of the event it was read at.
--                          An event is unread when it is after read_all_at and no row has the same key AND the same event_at (a research run
--                          tried again keeps its key but gets a new time, so it shows as unread again). "Mark all as read" deletes the rows at
--                          or before the cursor, so the table stays small.
-- The events themselves are NOT stored: they are read from the business tables (research_runs, discovery_runs, import_jobs, holds,
-- offer_selections), never from the audit log.
-- Users have no access to either table: RLS is enabled here and there is no policy. The server reaches both tables with the service role,
-- always filtered by the signed-in user id and organization id from the session (lib/server/notifications-store.ts). WS-SEC adds the
-- grants and the guard trigger (active membership, key format) in its own block (20261208030000 and later).
-- Not applied by WS-BE: applied to Supabase only after the owner's separate yes (kickoff, migration blocks).

create table if not exists public.notification_cursors (
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  read_all_at timestamptz not null,
  primary key (org_id, user_id)
);

create table if not exists public.notification_reads (
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  event_key text not null check (char_length(event_key) between 1 and 80),
  event_at timestamptz not null,
  read_at timestamptz not null default now(),
  primary key (org_id, user_id, event_key)
);

-- "Mark all as read" deletes a person's read marks at or before the cursor; the list reads a person's marks of the last 30 days.
create index if not exists notification_reads_owner_event_at_idx on public.notification_reads (org_id, user_id, event_at);

alter table public.notification_cursors enable row level security;
alter table public.notification_reads enable row level security;

-- No policy on purpose: a user session reads and writes nothing here (deny by default). The service role bypasses RLS.
revoke all on public.notification_cursors, public.notification_reads from anon, authenticated;
grant select, insert, update, delete on public.notification_cursors, public.notification_reads to service_role;

comment on table public.notification_cursors is 'CR-012 (WS-BE): "mark all as read" cursor per person; forward only. Server only (service role, filtered by user and organization); no user access.';
comment on table public.notification_reads is 'CR-012 (WS-BE): events a person marked as read (key kind:uuid and the event time). Server only (service role, filtered by user and organization); no user access.';
