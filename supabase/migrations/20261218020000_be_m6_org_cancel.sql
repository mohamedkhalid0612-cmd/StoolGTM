-- Milestone 6 (WS-BE-2): account cancellation (FR-CAP-5, AC34) and the audit log read path. NOT APPLIED: the coordinator applies it after review.
-- Contract: lib/contracts/governance.ts. Port: lib/server/org-cancel-store.ts and lib/server/audit-read-store.ts.
--
-- What it changes (nothing else):
--   1. `organizations.cancelled_at` and `organizations.delete_after` (both null while the organization is active). A cancelled organization is read-only until `delete_after`
--      (30 days after `cancelled_at`); the retention job (WS-BE-3) deletes everything after that date and keeps one deletion record.
--   2. A check: the two columns are both null or both set, and the end is after the start.
--   3. A partial index on `delete_after`, so the retention job finds the organizations that are due without reading every organization.
--   4. An index on `audit_events (org_id, id desc)`, so a page of the log (newest first, a cursor on the id) is one index scan. The log stays append-only: nothing here grants update or delete.
-- Only the server (service role) reads or writes these columns; users still have no update right on `organizations` except `name` (20261124030200). No personal data is stored here.
-- Idempotent: add column if not exists, drop constraint if exists then add, create index if not exists.

alter table public.organizations add column if not exists cancelled_at timestamptz;
alter table public.organizations add column if not exists delete_after timestamptz;

alter table public.organizations drop constraint if exists organizations_cancel_chk;
alter table public.organizations add constraint organizations_cancel_chk
  check ((cancelled_at is null) = (delete_after is null) and (delete_after is null or delete_after > cancelled_at));

comment on column public.organizations.cancelled_at is 'M6: when an Admin confirmed the cancellation. Null while the organization is active. Every write is refused (ORG_READ_ONLY) while set.';
comment on column public.organizations.delete_after is 'M6: the end of the read-only time (cancelled_at + 30 days). After it the retention job deletes the organization and keeps one deletion record.';

create index if not exists organizations_delete_after_idx on public.organizations (delete_after) where delete_after is not null;
create index if not exists audit_events_org_id_idx on public.audit_events (org_id, id desc);
