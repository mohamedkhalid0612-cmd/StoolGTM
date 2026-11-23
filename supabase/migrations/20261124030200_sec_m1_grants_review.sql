-- WS-SEC M1 (3/4): grants review (ERR-CO-009 rule: every table needs explicit grants in a "sec" migration).
-- Principle: least privilege. RLS decides WHICH rows; grants decide WHICH operations exist at all.
-- Anything not granted here is impossible for a logged-in user even if a policy is added by mistake.
-- service_role (server only) keeps the M0 grants. Idempotent: GRANT/REVOKE can be re-run.
-- RULE FOR EVERY FUTURE TABLE: add a "<timestamp>_sec_m<N>_*.sql" migration with its explicit grants and policies.

-- Future tables must not be reachable by API roles unless a sec migration says so.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- ---------- M1 tables used with the user's session ----------
-- organizations: read; update only the name (caps, status, send_after_approval, cancel_requested_at are server-owned).
revoke insert, update, delete on public.organizations from authenticated;
grant select on public.organizations to authenticated;
grant update (name) on public.organizations to authenticated;

-- memberships: read; admins add members and change roles/status (never move a row to another org or user).
revoke insert, update, delete on public.memberships from authenticated;
grant select, insert, delete on public.memberships to authenticated;
grant update (roles, status) on public.memberships to authenticated;

-- icp_versions: read and add; versions are immutable.
revoke insert, update, delete on public.icp_versions from authenticated;
grant select, insert on public.icp_versions to authenticated;

-- audit_events: insert and read only, for every role (FR-LOG-1).
revoke all on public.audit_events from anon, authenticated;
grant select, insert on public.audit_events to authenticated;
revoke update, delete, truncate on public.audit_events from service_role;
grant select, insert on public.audit_events to service_role;

-- usage_counters: members read; only the server writes.
revoke insert, update, delete on public.usage_counters from authenticated;
grant select on public.usage_counters to authenticated;

-- ---------- Tables that arrive in later milestones: no user-session access yet ----------
-- RLS stays enabled with no policies (deny-by-default). Privileges are removed from authenticated until the
-- milestone that needs them adds a matching sec migration. The server (service_role) is unaffected.
revoke all on
  public.import_jobs, public.import_rows, public.companies, public.contacts, public.freemail_domains,
  public.suppression_entries, public.client_entries, public.holds, public.research_runs,
  public.run_log_entries, public.findings, public.scores, public.drafts
from authenticated;

comment on table public.import_jobs is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M2. See project-docs/security/rls-matrix.md';
comment on table public.import_rows is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M2.';
comment on table public.companies is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M2.';
comment on table public.contacts is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M2.';
comment on table public.freemail_domains is 'RLS deny-by-default placeholder (WS-SEC M1); reference list, server-only until needed.';
comment on table public.suppression_entries is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M2.';
comment on table public.client_entries is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M2.';
comment on table public.holds is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M2.';
comment on table public.research_runs is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M3.';
comment on table public.run_log_entries is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M3.';
comment on table public.findings is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M3.';
comment on table public.scores is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M3/M4.';
comment on table public.drafts is 'RLS deny-by-default placeholder (WS-SEC M1); policies arrive in M5.';
