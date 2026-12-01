-- CR-008 Phase 1 public mentions (WS-BE). New tables only; nothing existing is changed.
-- Contract: lib/contracts/mentions.ts. Rules: project-docs/cr008-kickoff.md decision 7.
--   company_mentions     : the title and short snippet a search engine showed for a public page that names the company
--                          (the company's public social pages, news, press, blog). Context only: never used for a score.
--   company_social_links : the social links the company lists on its own website (links only), with the page that listed them.
-- Rows belong to a research run (on delete cascade); the latest finished run's rows are the ones shown.
-- Users only READ these tables (members of the organization). Every write is made by the server with the service role, scoped by the
-- verified organization id (ERR-CO-025): there is no user insert, update or delete grant or policy. WS-SEC adds the guard trigger
-- (platform list, personal-profile URL patterns) in its own block (20261202030000 and later).
-- `rank` (not in the contract) keeps the order the code chose (social pages first, then news by search order); the API does not return it.

create table if not exists public.company_mentions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  run_id uuid not null references public.research_runs (id) on delete cascade,
  platform text not null check (platform in ('LINKEDIN', 'INSTAGRAM', 'X', 'FACEBOOK', 'YOUTUBE', 'NEWS', 'WEB')),
  source_url text not null check (char_length(source_url) between 1 and 2000),
  title text not null default '' check (char_length(title) <= 300),
  snippet text not null check (char_length(snippet) <= 300),
  retrieved_at timestamptz not null default now(),
  rank integer not null default 0 check (rank >= 0)
);

create index if not exists company_mentions_org_company_idx on public.company_mentions (org_id, company_id);
create index if not exists company_mentions_run_idx on public.company_mentions (run_id);

create table if not exists public.company_social_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  run_id uuid not null references public.research_runs (id) on delete cascade,
  platform text not null check (platform in ('LINKEDIN', 'INSTAGRAM', 'X', 'FACEBOOK', 'YOUTUBE')),
  url text not null check (char_length(url) between 1 and 2000),
  found_on text not null check (char_length(found_on) between 1 and 2000)
);

create index if not exists company_social_links_org_company_idx on public.company_social_links (org_id, company_id);
create index if not exists company_social_links_run_idx on public.company_social_links (run_id);

alter table public.company_mentions enable row level security;
alter table public.company_social_links enable row level security;

drop policy if exists company_mentions_select_own_org on public.company_mentions;
create policy company_mentions_select_own_org on public.company_mentions
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists company_social_links_select_own_org on public.company_social_links;
create policy company_social_links_select_own_org on public.company_social_links
  for select to authenticated
  using (org_id = (select private.current_org_id()));

revoke all on public.company_mentions, public.company_social_links from anon, authenticated;
grant select on public.company_mentions, public.company_social_links to authenticated;
grant select, insert, update, delete on public.company_mentions, public.company_social_links to service_role;

comment on table public.company_mentions is 'CR-008 (WS-BE): public search-result mentions of a company (title and snippet only, never page text); context, not verified; users read own org; the server writes (service role).';
comment on table public.company_social_links is 'CR-008 (WS-BE): social links the company lists on its own website (links only); users read own org; the server writes (service role).';
