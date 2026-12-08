-- CR-012 (WS-BE, P-45): when a company search ended. Nullable: runs from before this column keep null and are dated by created_at.
-- The server sets it (service role) in the same update that moves a run from SEARCHING to SHORTLISTED or FAILED (finishDiscoveryRun in
-- lib/server/supabase-store.ts), so a finished or failed search is dated by its end. It is never set again after that update.
-- Grants are unchanged: authenticated keeps table-level SELECT (the new column follows it) and no write; the service role writes.
-- Applied to Supabase only after the owner's separate yes.

alter table public.discovery_runs add column if not exists finished_at timestamptz;

create index if not exists discovery_runs_org_finished_idx on public.discovery_runs (org_id, finished_at desc);

comment on column public.discovery_runs.finished_at is 'CR-012 (P-45): when the search ended (SHORTLISTED or FAILED); null for runs from before the column. Set by the server only.';
