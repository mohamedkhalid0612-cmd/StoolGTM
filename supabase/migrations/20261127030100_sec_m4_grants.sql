-- WS-SEC M4 (2/3): explicit grants for the evidence tables (ERR-CO-009: default privileges are revoked, so nothing works
-- without a GRANT). RLS (migration 1/3) decides WHICH rows; these grants decide WHICH operations exist.
-- Table-level grants are used on purpose: a column the WS-BE M4 migration adds (findings.resolution, scores.run_id,
-- status, reason, usable_facts) is covered automatically, so no column can slip through with a wrong privilege.
-- `authenticated` gets SELECT only: there is no user path that writes findings or scores (the resolution route is a
-- server route using the service role). anon gets nothing. Idempotent: GRANT and REVOKE can be re-run.

revoke all on public.findings, public.scores from anon, authenticated;

grant select on public.findings, public.scores to authenticated;

-- Server side (service role: Next.js server routes and the research Edge Function). No TRUNCATE.
grant select, insert, update, delete on public.findings, public.scores to service_role;
grant usage, select on all sequences in schema public to service_role;

comment on table public.findings is 'M4 (WS-SEC): users read own org; server writes only (extraction, conflict resolution); verified findings carry provenance; snippet at most 300 characters.';
comment on table public.scores is 'M4 (WS-SEC): users read own org; server writes only (computeScore result, one current row per company); holds facts ids and one-sentence explanations, never page text.';
