-- WS-SEC M4c (1/2): grants for the new icp_versions columns profile, analysis and complete (CR-007).
-- Source of truth: lib/contracts/icp.ts and project-docs/m4c-kickoff.md design decision 1 ("labels are set by the SERVER").
-- FINDING (ERR-CO-025 class): sec M1 gave `authenticated` INSERT on the whole icp_versions table (admin policy). New columns would
-- be covered automatically, so an admin could write profile.*.label = VERIFIED_ON_SITE with a made-up quote straight through the
-- Data API and bypass the server's relabelling. Fix: users keep SELECT; INSERT stays only for the pre-M4c columns (the manual
-- criteria path); profile, analysis and complete are written by the server (service role, organization id from the verified session).
-- Idempotent: REVOKE and GRANT can be re-run. No UPDATE or DELETE exists for users (versions are immutable, FR-ICP-3).

revoke insert on public.icp_versions from authenticated;

grant select on public.icp_versions to authenticated;
-- Column list = the columns that exist before M4c. A column added later has NO user privilege until a sec migration says so.
grant insert (org_id, version, criteria, freshness_months, created_by, source, evidence) on public.icp_versions to authenticated;

grant select, insert on public.icp_versions to service_role;

comment on table public.icp_versions is 'M4c (WS-SEC): users read own org; users may insert only the manual-criteria columns; profile, analysis and complete are written by the server (service role) only; immutable.';
