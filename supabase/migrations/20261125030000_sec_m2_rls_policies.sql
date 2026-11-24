-- WS-SEC M2 (1/3): org-scoped, role-aware RLS policies for the M2 tables. NFR-SEC-1/2/3, FR-DUP-1..3, AC31.
-- Source of the roles: the route table in lib/contracts/company.ts.
--   import and manual entry: admin, researcher | suppression and client lists: admin
--   manual hold and release: admin, reviewer   | every read: all roles | anon: nothing
-- Rules for every policy: "to authenticated" only; every row test scoped by private.current_org_id();
-- a role test via private.has_role() where the PRD restricts the action. Idempotent (drop, then create).
-- Rows that reference another table's row (contacts, holds -> companies) also prove the referenced row is
-- visible to the caller, so a foreign key can never point into another organization (FK checks bypass RLS).
-- Not granted to users (server only, service_role): import_jobs and import_rows writes, contacts update/delete,
-- every DELETE on companies, every write on freemail_domains.

-- ---------- import_jobs: members read; the server writes (counts, status, attestation) ----------
drop policy if exists import_jobs_select_own_org on public.import_jobs;
create policy import_jobs_select_own_org on public.import_jobs
  for select to authenticated
  using (org_id = (select private.current_org_id()));

-- ---------- import_rows: members read; the server writes ----------
drop policy if exists import_rows_select_own_org on public.import_rows;
create policy import_rows_select_own_org on public.import_rows
  for select to authenticated
  using (org_id = (select private.current_org_id()));

-- ---------- companies: members read; admin and researcher add; admin and reviewer change hold state ----------
drop policy if exists companies_select_own_org on public.companies;
create policy companies_select_own_org on public.companies
  for select to authenticated
  using (org_id = (select private.current_org_id()));

-- A user-created company can only start in a gate-decided state: never RESEARCHED or any run state.
drop policy if exists companies_insert_importer on public.companies;
create policy companies_insert_importer on public.companies
  for insert to authenticated
  with check (
    org_id = (select private.current_org_id())
    and ((select private.has_role('admin')) or (select private.has_role('researcher')))
    and status in ('IMPORTED', 'ON_HOLD', 'DUPLICATE', 'SUPPRESSED', 'BLOCKED_EXISTING_CLIENT')
  );

-- Hold and release (FR-SUP-4) move status and hold_reason; column grants limit what can change.
drop policy if exists companies_update_hold on public.companies;
create policy companies_update_hold on public.companies
  for update to authenticated
  using (
    org_id = (select private.current_org_id())
    and ((select private.has_role('admin')) or (select private.has_role('reviewer')))
  )
  with check (
    org_id = (select private.current_org_id())
    and ((select private.has_role('admin')) or (select private.has_role('reviewer')))
  );
-- No DELETE policy: users never delete companies (privilege also revoked).

-- ---------- contacts: members read; admin and researcher add (from the user's own list) ----------
drop policy if exists contacts_select_own_org on public.contacts;
create policy contacts_select_own_org on public.contacts
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists contacts_insert_importer on public.contacts;
create policy contacts_insert_importer on public.contacts
  for insert to authenticated
  with check (
    org_id = (select private.current_org_id())
    and ((select private.has_role('admin')) or (select private.has_role('researcher')))
    and exists (
      select 1 from public.companies c
      where c.id = contacts.company_id and c.org_id = (select private.current_org_id())
    )
  );
-- No UPDATE or DELETE policy: contacts are corrected by a new import, never edited in place by users.

-- ---------- freemail_domains: reference list, no org_id; any signed-in user reads; server-only write ----------
-- Deliberately no scan exception and no always-true condition: the caller must be signed in (anon has nothing).
drop policy if exists freemail_domains_select_authenticated on public.freemail_domains;
create policy freemail_domains_select_authenticated on public.freemail_domains
  for select to authenticated
  using ((select auth.uid()) is not null);

-- ---------- suppression_entries: members read; admins add and remove ----------
drop policy if exists suppression_entries_select_own_org on public.suppression_entries;
create policy suppression_entries_select_own_org on public.suppression_entries
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists suppression_entries_insert_admin on public.suppression_entries;
create policy suppression_entries_insert_admin on public.suppression_entries
  for insert to authenticated
  with check (
    org_id = (select private.current_org_id())
    and (select private.has_role('admin'))
    and added_by = (select auth.uid())
  );

drop policy if exists suppression_entries_delete_admin on public.suppression_entries;
create policy suppression_entries_delete_admin on public.suppression_entries
  for delete to authenticated
  using (org_id = (select private.current_org_id()) and (select private.has_role('admin')));
-- No UPDATE policy: an entry is added or removed, never edited.

-- ---------- client_entries: members read; admins add and remove ----------
drop policy if exists client_entries_select_own_org on public.client_entries;
create policy client_entries_select_own_org on public.client_entries
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists client_entries_insert_admin on public.client_entries;
create policy client_entries_insert_admin on public.client_entries
  for insert to authenticated
  with check (org_id = (select private.current_org_id()) and (select private.has_role('admin')));

drop policy if exists client_entries_delete_admin on public.client_entries;
create policy client_entries_delete_admin on public.client_entries
  for delete to authenticated
  using (org_id = (select private.current_org_id()) and (select private.has_role('admin')));

-- ---------- holds: members read; admin and reviewer place (MANUAL only) and release ----------
drop policy if exists holds_select_own_org on public.holds;
create policy holds_select_own_org on public.holds
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists holds_insert_manual on public.holds;
create policy holds_insert_manual on public.holds
  for insert to authenticated
  with check (
    org_id = (select private.current_org_id())
    and ((select private.has_role('admin')) or (select private.has_role('reviewer')))
    and reason = 'MANUAL'
    and placed_by = (select auth.uid())
    and released_at is null
    and exists (
      select 1 from public.companies c
      where c.id = holds.company_id and c.org_id = (select private.current_org_id())
    )
  );

-- Release: only an open hold, and the releaser is the caller. Column grants allow released_by/released_at only.
drop policy if exists holds_update_release on public.holds;
create policy holds_update_release on public.holds
  for update to authenticated
  using (
    org_id = (select private.current_org_id())
    and ((select private.has_role('admin')) or (select private.has_role('reviewer')))
    and released_at is null
  )
  with check (
    org_id = (select private.current_org_id())
    and ((select private.has_role('admin')) or (select private.has_role('reviewer')))
    and released_by = (select auth.uid())
  );
-- No DELETE policy: holds are history.
