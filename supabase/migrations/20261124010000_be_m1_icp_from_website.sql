-- CR-003: the ICP is created automatically from the client's own website.
-- Additive only: two columns on icp_versions and one on organizations. No data is changed or removed.
-- RLS and grants are unchanged: organizations keeps column-level UPDATE (name only), so website_url is written
-- by the server (service role) only; icp_versions keeps SELECT and INSERT for authenticated, which covers the new columns.

alter table public.organizations
  add column if not exists website_url text
  check (website_url is null or length(website_url) between 4 and 300);

alter table public.icp_versions
  add column if not exists source text not null default 'manual'
  check (source in ('manual', 'website'));

-- Evidence per ICP field: [{ field, basis: 'stated'|'inferred', snippet?, source_url?, note? }]
alter table public.icp_versions
  add column if not exists evidence jsonb not null default '[]'::jsonb
  check (jsonb_typeof(evidence) = 'array');
