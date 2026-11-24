-- WS-SEC M3 (1/3): RLS policies for the research tables. NFR-SEC-1/2/3, FR-RES, FR-LOG-2, AC31-style isolation.
-- Source of truth for who writes what: the header of lib/contracts/run.ts (lesson ERR-CO-025).
--   Users READ research_runs, run_log_entries, findings and usage_counters of their own organization (every role).
--   ALL writes (queue a run, claim, log, finish, cancel flag, findings, counters) are server side with the
--   service role, organization id taken from the verified session or from the claimed run. So there is
--   deliberately NO insert, update or delete policy here: with RLS on and no policy, a user session cannot write.
--   anon gets nothing (no policy for it, no privilege in migration 2/3).
-- Rules: "to authenticated" only; every row test scoped by private.current_org_id(). Idempotent (drop, then create).
-- usage_counters already has its select policy from sec M1 (usage_counters_select_own_org); it is not repeated.

-- ---------- research_runs: members read; the server writes ----------
drop policy if exists research_runs_select_own_org on public.research_runs;
create policy research_runs_select_own_org on public.research_runs
  for select to authenticated
  using (org_id = (select private.current_org_id()));

-- ---------- run_log_entries: members read the log of their organization's runs; the server writes ----------
-- The M3 log holds URLs (host and path), HTTP status and robots decisions, never page text (FR-LOG-5), so the
-- whole organization may read it. The PRD (FR-LOG-4) wording "others see their own items" is recorded as SEC-F12.
drop policy if exists run_log_entries_select_own_org on public.run_log_entries;
create policy run_log_entries_select_own_org on public.run_log_entries
  for select to authenticated
  using (org_id = (select private.current_org_id()));

-- ---------- findings: members read; the server writes (M4 extraction) ----------
drop policy if exists findings_select_own_org on public.findings;
create policy findings_select_own_org on public.findings
  for select to authenticated
  using (org_id = (select private.current_org_id()));
