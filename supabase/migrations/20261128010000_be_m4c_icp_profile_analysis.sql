-- CR-007 (M4c): the deeper ICP. Additive only: three columns on icp_versions. No data is changed or removed.
--  profile  : the profile sections (offering, customer type, pain points, ...) with a label and quote per item. Null on older versions.
--  analysis : qualification, confidence, missing information, validation, all computed by code when saved. Null on older versions.
--  complete : false while a customer industry or a country is still missing (an incomplete draft). Older versions are complete.
-- Research reads only the latest complete version (FR-ICP-4).
-- RLS and grants are unchanged here (WS-SEC reviews them): members read, and the server writes with the service role scoped by the
-- verified organization id (ERR-CO-025). Versions stay immutable (FR-ICP-3): there is no UPDATE grant.

alter table public.icp_versions
  add column if not exists profile jsonb
  check (profile is null or jsonb_typeof(profile) = 'object');

alter table public.icp_versions
  add column if not exists analysis jsonb
  check (analysis is null or jsonb_typeof(analysis) = 'object');

alter table public.icp_versions
  add column if not exists complete boolean not null default true;

-- Research looks up the latest complete version of an organization.
create index if not exists icp_versions_org_complete_version_idx
  on public.icp_versions (org_id, complete, version desc);
