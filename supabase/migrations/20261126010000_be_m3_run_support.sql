-- M3 research runs support (WS-BE). Additive only; RLS policies and grants for these tables belong to the `sec` migrations.
-- Contracts: lib/contracts/run.ts (RunSummary.message, RunSummary.partial), PRD v2.2 FR-CAP-4, NFR-REL-2.

-- Plain-English one-liner shown in the UI (NFR-REL-2) and the "cancelled with pages read" flag (AC33).
alter table public.research_runs add column if not exists message text not null default '' check (char_length(message) <= 300);
alter table public.research_runs add column if not exists partial boolean not null default false;

-- Latest run of a company (GET /api/companies/[id]/research) and the run log of one run, in order.
create index if not exists research_runs_org_company_created on public.research_runs (org_id, company_id, created_at desc);
create index if not exists run_log_entries_run_id_id on public.run_log_entries (run_id, id);

-- Atomic monthly counter bump (FR-CAP: research runs per month). Called by the server with the service role only.
create or replace function public.increment_usage_counter(p_org_id uuid, p_period date, p_metric text)
returns integer
language sql
security invoker
set search_path = ''
as $$
  insert into public.usage_counters (org_id, period, metric, used)
  values (p_org_id, p_period, p_metric, 1)
  on conflict (org_id, period, metric) do update set used = public.usage_counters.used + 1
  returning used;
$$;

revoke all on function public.increment_usage_counter(uuid, date, text) from public, anon, authenticated;
grant execute on function public.increment_usage_counter(uuid, date, text) to service_role;
