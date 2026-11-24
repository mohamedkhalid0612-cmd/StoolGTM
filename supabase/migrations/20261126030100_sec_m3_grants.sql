-- WS-SEC M3 (2/3): explicit grants for the research tables (ERR-CO-009: default privileges are revoked, so nothing
-- works without a GRANT). RLS (migration 1/3) decides WHICH rows; these grants decide WHICH operations exist.
-- The M0 baseline gave `authenticated` full privileges on these tables and sec M1 revoked them again; this file
-- states the final M3 position explicitly, so a reader does not have to replay history. anon gets nothing.
-- Idempotent: GRANT and REVOKE can be re-run.

revoke all on
  public.research_runs, public.run_log_entries, public.findings, public.usage_counters
from anon, authenticated;

-- Users read; the server writes (cancel, retry, start and every status change go through server routes).
grant select on
  public.research_runs, public.run_log_entries, public.findings, public.usage_counters
to authenticated;

-- Server side (service role: Next.js server routes and the research Edge Function): explicit and complete.
-- No TRUNCATE. run_log_entries.id is an identity column: the sequence needs usage for inserts.
grant select, insert, update, delete on
  public.research_runs, public.run_log_entries, public.findings, public.usage_counters
to service_role;
grant usage, select on all sequences in schema public to service_role;

comment on table public.research_runs is 'M3 (WS-SEC): users read own org; ALL writes server side (service role). See project-docs/security/rls-matrix.md';
comment on table public.run_log_entries is 'M3 (WS-SEC): users read own org; server writes only; never page text or secrets (FR-LOG-5).';
comment on table public.findings is 'M3 (WS-SEC): users read own org; server writes only (M4 extraction); verified findings carry provenance.';
comment on table public.usage_counters is 'M3 (WS-SEC): users read own org; server bumps counters only.';
