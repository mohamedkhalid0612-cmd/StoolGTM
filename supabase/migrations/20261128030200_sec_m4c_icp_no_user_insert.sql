-- M4c audit (2026-11-26, D3 + M4-I7), written by the coordinator in the WS-SEC block.
-- FINDING: `authenticated` still had INSERT on the criteria and evidence columns of icp_versions. An admin could insert evidence with
-- basis "stated" and an invented quote straight through the Data API, and the page and the confidence score would show it as verified.
-- Since M4c the server writes every ICP version with the service role (organization id from the verified session, labels set by the
-- server), so users no longer need INSERT at all. Users keep SELECT.
-- Also closes M4-I7: TRUNCATE, REFERENCES and TRIGGER were left on organizations, memberships and icp_versions from M0/M1 for `authenticated`.
-- Idempotent: REVOKE can be re-run.

revoke insert on public.icp_versions from authenticated;
revoke insert (org_id, version, criteria, freshness_months, created_by, source, evidence, profile, analysis, complete) on public.icp_versions from authenticated;

revoke truncate, references, trigger on public.organizations from authenticated;
revoke truncate, references, trigger on public.memberships from authenticated;
revoke truncate, references, trigger on public.icp_versions from authenticated;

grant select on public.icp_versions to authenticated;

comment on table public.icp_versions is 'M4c (WS-SEC): users read their own organization; ALL writes are server-side (service role), so labels and quotes cannot be forged through the Data API. Versions are immutable (no UPDATE or DELETE).';
