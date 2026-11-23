-- WS-SEC M1 (2/4): org-scoped, role-aware RLS policies for the M1 tables. NFR-SEC-1/3, FR-LOG-1/4, AC30.
-- Rules applied to every policy below:
--   * "to authenticated" only: nothing is granted to anon or public;
--   * every row test is scoped to the caller's own organization via private.current_org_id();
--   * a role test (private.has_role) is added where the PRD restricts an action.
-- Tables without policies stay deny-by-default (see project-docs/security/rls-matrix.md).
-- Idempotent: each policy is dropped if present, then created.

-- ---------- organizations: members read their own organization; admins may rename it ----------
drop policy if exists organizations_select_own on public.organizations;
create policy organizations_select_own on public.organizations
  for select to authenticated
  using (id = (select private.current_org_id()));

drop policy if exists organizations_update_admin on public.organizations;
create policy organizations_update_admin on public.organizations
  for update to authenticated
  using (id = (select private.current_org_id()) and (select private.has_role('admin')))
  with check (id = (select private.current_org_id()) and (select private.has_role('admin')));
-- No INSERT or DELETE policy: organizations are created and cancelled by the server only.

-- ---------- memberships: members read their organization's roster; admins manage it (FR-ORG-2) ----------
drop policy if exists memberships_select_own_org on public.memberships;
create policy memberships_select_own_org on public.memberships
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists memberships_insert_admin on public.memberships;
create policy memberships_insert_admin on public.memberships
  for insert to authenticated
  with check (org_id = (select private.current_org_id()) and (select private.has_role('admin')));

drop policy if exists memberships_update_admin on public.memberships;
create policy memberships_update_admin on public.memberships
  for update to authenticated
  using (org_id = (select private.current_org_id()) and (select private.has_role('admin')))
  with check (org_id = (select private.current_org_id()) and (select private.has_role('admin')));

drop policy if exists memberships_delete_admin on public.memberships;
create policy memberships_delete_admin on public.memberships
  for delete to authenticated
  using (org_id = (select private.current_org_id()) and (select private.has_role('admin')));

-- ---------- icp_versions: all members read; admins add new versions; versions are immutable (FR-ICP-3) ----------
drop policy if exists icp_versions_select_own_org on public.icp_versions;
create policy icp_versions_select_own_org on public.icp_versions
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists icp_versions_insert_admin on public.icp_versions;
create policy icp_versions_insert_admin on public.icp_versions
  for insert to authenticated
  with check (
    org_id = (select private.current_org_id())
    and (select private.has_role('admin'))
    and created_by = (select auth.uid())
  );
-- No UPDATE or DELETE policy: saving always creates a new version.

-- ---------- audit_events: admins read their organization's log; everyone inserts; no change ever (FR-LOG-1/4) ----------
drop policy if exists audit_events_select_admin on public.audit_events;
create policy audit_events_select_admin on public.audit_events
  for select to authenticated
  using (org_id = (select private.current_org_id()) and (select private.has_role('admin')));

drop policy if exists audit_events_insert_own_org on public.audit_events;
create policy audit_events_insert_own_org on public.audit_events
  for insert to authenticated
  with check (org_id = (select private.current_org_id()) and actor = (select auth.uid()));
-- No UPDATE or DELETE policy; privileges are also revoked and triggers block them (migration 4/4).

-- ---------- usage_counters: members read their organization's usage; only the server writes ----------
drop policy if exists usage_counters_select_own_org on public.usage_counters;
create policy usage_counters_select_own_org on public.usage_counters
  for select to authenticated
  using (org_id = (select private.current_org_id()));
