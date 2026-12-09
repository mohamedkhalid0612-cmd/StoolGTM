-- CR-012 Home activity and notifications (WS-BE, kickoff decision 2 and G4-1, plan 4.2): (org_id, ts desc) indexes on the timestamps that
-- are never rewritten and that the activity chart and the bell read, organisation by organisation, over a date range.
-- Indexes only: no table, column, grant, policy or data changes. Applied to Supabase only after the owner's separate yes.
--   companies.created_at          companies added (companies_org_status_created leads with status, so it cannot serve a range over every status)
--   import_jobs.created_at        imports completed and rows accepted
--   research_runs.created_at      research started (research_runs_org_company_created leads with company_id)
--   research_runs.ended_at        research finished (a retry clears and sets it again: each run counts once, at its latest end)
--   discovery_runs.confirmed_at   shortlists confirmed (created_at is already covered by discovery_runs_org_created_idx;
--                                 finished_at gets its index in 20261208010200_be_cr012_discovery_finished_at.sql, where the column is added)
--   holds.placed_at, released_at  manual holds placed and released; (org_id, released_at) also serves the open-holds count (released_at is null)
--   offer_selections.selected_at  offers selected (offer_selections_org_version_idx leads with icp_version)
--   icp_versions.created_at       ICP versions saved

create index if not exists companies_org_created_idx on public.companies (org_id, created_at desc);
create index if not exists import_jobs_org_created_idx on public.import_jobs (org_id, created_at desc);
create index if not exists research_runs_org_created_idx on public.research_runs (org_id, created_at desc);
create index if not exists research_runs_org_ended_idx on public.research_runs (org_id, ended_at desc);
create index if not exists discovery_runs_org_confirmed_idx on public.discovery_runs (org_id, confirmed_at desc);
create index if not exists holds_org_placed_idx on public.holds (org_id, placed_at desc);
create index if not exists holds_org_released_idx on public.holds (org_id, released_at desc);
create index if not exists offer_selections_org_selected_idx on public.offer_selections (org_id, selected_at desc);
create index if not exists icp_versions_org_created_idx on public.icp_versions (org_id, created_at desc);
