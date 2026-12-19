-- Outreach assessments are produced and read by the server within its verified workspace scope.
create table public.outreach_qualifications (
  org_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.outreach_contacts(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  icp_version integer not null check (icp_version > 0),
  profile_url text not null,
  checked_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > checked_at),
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  primary key (org_id, contact_id, icp_version)
);
create index outreach_qualifications_recent on public.outreach_qualifications(org_id, icp_version, checked_at desc);
alter table public.outreach_qualifications enable row level security;
revoke all on public.outreach_qualifications from public, anon, authenticated;
grant select, insert, update, delete on public.outreach_qualifications to service_role;
