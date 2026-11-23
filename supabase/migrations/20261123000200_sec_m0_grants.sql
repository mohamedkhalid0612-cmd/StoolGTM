-- M0 security baseline: table privileges (written by the coordinator in M0; owned by WS-SEC from M1).
-- Context: this Supabase project does NOT grant table privileges to API roles automatically
-- (verified 2026-11-23: secret key got 42501 "permission denied for table organizations").
--
-- Model (PRD v2.2 §7.9, NFR-SEC-1):
--   service_role  (secret key; server and Edge Functions only): read/write, bypasses RLS by design
--   authenticated (logged-in users): read/write privileges, BUT every table has RLS enabled with
--                 no policies yet, so they still see nothing until WS-SEC adds org-scoped policies
--   anon          (not logged in): NO access to any application table
-- Audit log is insert-only for every role (FR-LOG-1).

grant usage on schema public to service_role, authenticated;
revoke all on all tables in schema public from anon;

grant select, insert, update, delete on
  public.organizations, public.memberships, public.icp_versions, public.import_jobs, public.companies,
  public.import_rows, public.contacts, public.suppression_entries, public.client_entries, public.holds,
  public.research_runs, public.run_log_entries, public.findings, public.scores, public.drafts, public.usage_counters
to service_role, authenticated;

-- Reference list: readable by app users; only the server changes it.
grant select on public.freemail_domains to authenticated;
grant select, insert, update, delete on public.freemail_domains to service_role;

-- Append-only audit log: insert and read only; no update or delete for anyone.
grant select, insert on public.audit_events to service_role, authenticated;
revoke update, delete, truncate on public.audit_events from service_role, authenticated, anon;

-- Identity columns (run_log_entries, audit_events) need sequence usage for inserts.
grant usage, select on all sequences in schema public to service_role, authenticated;
