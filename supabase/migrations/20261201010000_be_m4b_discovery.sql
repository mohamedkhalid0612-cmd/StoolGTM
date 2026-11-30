-- M4b lead discovery and shortlist (WS-BE, CR-006). New tables only; nothing existing is changed.
-- Contract: lib/contracts/discovery.ts. Rules: project-docs/m4b-kickoff.md decisions 9 to 13.
--   discovery_runs       : one row per "Find companies" run. `queries` are the searches sent (built by code from the ICP), `counts` how many
--                          results each filter step removed. Counts and queries only: no snippets, no page text.
--   discovery_candidates : the ranked shortlist of a run. Company level only: name, domain, country, the public page and the quote that
--                          show why it matches. NO person fields.
-- Users only READ these tables (members of the organization). Every write is made by the server with the service role, scoped by the
-- verified organization id (ERR-CO-025, rls-matrix.md): there is no user insert, update or delete grant or policy, so a client cannot set
-- `removed`, `gate_result`, `company_id`, `research_started` or the rank directly. WS-SEC reviews the grants and adds the guard trigger
-- (source_url and quote required, rank 1 to 25, domain not empty).

create table if not exists public.discovery_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  icp_version integer not null check (icp_version >= 1),
  -- Not a foreign key on purpose: regenerating offers replaces the offer row, and the run must stay readable (it becomes stale instead).
  offer_id uuid not null,
  status text not null default 'SEARCHING' check (status in ('SEARCHING', 'SHORTLISTED', 'CONFIRMED', 'FAILED')),
  queries jsonb not null default '[]'::jsonb check (jsonb_typeof(queries) = 'array'),
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  message text check (message is null or char_length(message) <= 300),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);

create index if not exists discovery_runs_org_created_idx on public.discovery_runs (org_id, created_at desc);

create table if not exists public.discovery_candidates (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.discovery_runs (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  rank integer not null check (rank between 1 and 25),
  name text not null check (char_length(name) between 1 and 200),
  domain text not null check (char_length(domain) between 3 and 253),
  country char(2),
  source_url text not null check (char_length(source_url) between 1 and 2000),
  quote text not null check (char_length(quote) between 10 and 500),
  fit jsonb not null check (jsonb_typeof(fit) = 'array'),
  fit_score numeric(3, 2) not null check (fit_score >= 0 and fit_score <= 1),
  matched_count integer not null check (matched_count between 0 and 6),
  checked_count integer not null check (checked_count between 1 and 6),
  removed boolean not null default false,
  gate_result text check (gate_result is null or gate_result in ('ACCEPTED', 'REJECTED_INVALID', 'DUPLICATE', 'SUPPRESSED', 'BLOCKED_EXISTING_CLIENT', 'ON_HOLD')),
  company_id uuid references public.companies (id) on delete set null,
  research_started boolean not null default false,
  unique (run_id, rank),
  unique (run_id, domain)
);

create index if not exists discovery_candidates_org_run_idx on public.discovery_candidates (org_id, run_id);

alter table public.discovery_runs enable row level security;
alter table public.discovery_candidates enable row level security;

drop policy if exists discovery_runs_select_own_org on public.discovery_runs;
create policy discovery_runs_select_own_org on public.discovery_runs
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists discovery_candidates_select_own_org on public.discovery_candidates;
create policy discovery_candidates_select_own_org on public.discovery_candidates
  for select to authenticated
  using (org_id = (select private.current_org_id()));

revoke all on public.discovery_runs, public.discovery_candidates from anon, authenticated;
grant select on public.discovery_runs, public.discovery_candidates to authenticated;
grant select, insert, update, delete on public.discovery_runs, public.discovery_candidates to service_role;

comment on table public.discovery_runs is 'M4b (WS-BE): one lead discovery run per row; queries and filter counts only; users read own org; the server writes (service role).';
comment on table public.discovery_candidates is 'M4b (WS-BE): the ranked shortlist of a run; company level only (no person data); users read own org; the server writes (service role); nothing is created or researched until the run is confirmed.';
