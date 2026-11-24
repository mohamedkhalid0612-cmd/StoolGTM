-- WS-SEC M2 (2/3): explicit grants for the M2 tables (ERR-CO-009: default privileges are revoked, so nothing
-- works without a GRANT). RLS (migration 1/3) decides WHICH rows; these grants decide WHICH operations exist.
-- anon gets nothing. service_role (server only) keeps its M0 grants. Idempotent: GRANT/REVOKE can be re-run.

revoke all on
  public.import_jobs, public.import_rows, public.companies, public.contacts, public.freemail_domains,
  public.suppression_entries, public.client_entries, public.holds
from anon, authenticated;

-- import_jobs, import_rows: users read; the server writes.
grant select on public.import_jobs to authenticated;
grant select on public.import_rows to authenticated;

-- companies: read; insert (policy limits role and starting status); update only hold-related and display columns;
-- never delete. org_id, domain_normalized, company_number, country, source_of_record and collected_on cannot change.
grant select, insert on public.companies to authenticated;
grant update (status, hold_reason, notes, updated_at) on public.companies to authenticated;

-- contacts: read and add; no update or delete by users.
grant select, insert on public.contacts to authenticated;

-- freemail_domains: read only (signed-in users); the server maintains the list.
grant select on public.freemail_domains to authenticated;

-- suppression_entries, client_entries: read, add, remove; entries are never edited.
grant select, insert, delete on public.suppression_entries to authenticated;
grant select, insert, delete on public.client_entries to authenticated;

-- holds: read, place, release (release touches only these two columns); no delete.
grant select, insert on public.holds to authenticated;
grant update (released_by, released_at) on public.holds to authenticated;

-- Server side: make the intended service_role access explicit (no TRUNCATE-style surprises are needed).
grant select, insert, update, delete on
  public.import_jobs, public.import_rows, public.companies, public.contacts, public.freemail_domains,
  public.suppression_entries, public.client_entries, public.holds
to service_role;

comment on table public.import_jobs is 'M2 (WS-SEC): users read own org; server writes. See project-docs/security/rls-matrix.md';
comment on table public.import_rows is 'M2 (WS-SEC): users read own org; server writes.';
comment on table public.companies is 'M2 (WS-SEC): users read; admin/researcher insert; admin/reviewer hold columns only; never deleted by users.';
comment on table public.contacts is 'M2 (WS-SEC): users read; admin/researcher insert; no user update or delete.';
comment on table public.freemail_domains is 'M2 (WS-SEC): reference list, read for authenticated; server-only write.';
comment on table public.suppression_entries is 'M2 (WS-SEC): users read; admin add/remove.';
comment on table public.client_entries is 'M2 (WS-SEC): users read; admin add/remove.';
comment on table public.holds is 'M2 (WS-SEC): users read; admin/reviewer place MANUAL hold and release.';
