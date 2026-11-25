-- M4 evidence and scoring support (WS-BE). Additive only. Contracts: lib/contracts/evidence.ts, lib/contracts/run.ts (saveFindings, saveScore).
-- Users only READ findings and scores; the server writes with the service role (ERR-CO-025, rls-matrix.md). New columns inherit the
-- table-level grants of the sec M3 migrations (select for authenticated, everything for service_role). WS-SEC reviews the grants and adds
-- the read policy for `scores` (it is still deny-by-default: sec M1 placeholder). Column names checked against 20261123000100_be_m0_schema_draft.sql.

-- A reviewer's decision on a conflict (AC17, AC18): the chosen fact is kept, the other one is rejected. The stored label stays CONFLICTING.
alter table public.findings add column if not exists resolution text check (resolution is null or resolution in ('CHOSEN', 'REJECTED'));

-- Findings of one company, newest run first (GET /api/companies/[id]/findings).
create index if not exists findings_org_company on public.findings (org_id, company_id);

-- Instruction-like text was seen on a page of this run (FR-RES-7). A flag only, never the text.
alter table public.research_runs add column if not exists injection_flagged boolean not null default false;

-- One current score per company ("a new run replaces the company's findings and score"). `criteria` and `summary` stay NOT NULL:
-- a result without a score (NO_EVIDENCE, NEEDS_RESOLUTION) stores '[]' and '{}'.
alter table public.scores add column if not exists run_id uuid references public.research_runs (id) on delete set null;
alter table public.scores add column if not exists status text not null default 'SCORED' check (status in ('SCORED', 'NO_EVIDENCE', 'NEEDS_RESOLUTION'));
alter table public.scores add column if not exists reason text check (reason is null or char_length(reason) <= 300);
alter table public.scores add column if not exists usable_facts integer not null default 0 check (usable_facts >= 0);
create unique index if not exists scores_one_per_company on public.scores (company_id);

-- Atomic: the findings of the company are replaced by the findings of this run, and the run records the injection flag.
-- Called by the server with the service role only. p_findings is a jsonb array of finding objects (id, claim, field, label,
-- source_url, retrieved_at, published_on, snippet, signal_type). Table checks (verified_has_provenance, snippet length <= 300) still apply.
create or replace function public.replace_company_findings(p_org_id uuid, p_company_id uuid, p_run_id uuid, p_findings jsonb, p_injection boolean)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
begin
  if not exists (select 1 from public.research_runs r where r.id = p_run_id and r.org_id = p_org_id and r.company_id = p_company_id) then
    raise exception 'run does not belong to this organization and company' using errcode = '23514';
  end if;
  delete from public.findings where org_id = p_org_id and company_id = p_company_id;
  insert into public.findings (id, org_id, company_id, run_id, claim, field, label, source_url, retrieved_at, published_on, snippet, signal_type)
  select f.id, p_org_id, p_company_id, p_run_id, f.claim, f.field, f.label, f.source_url, f.retrieved_at, f.published_on, f.snippet, f.signal_type
  from jsonb_to_recordset(coalesce(p_findings, '[]'::jsonb)) as f(
    id uuid, claim text, field text, label text, source_url text, retrieved_at timestamptz, published_on date, snippet text, signal_type text
  );
  get diagnostics n = row_count;
  update public.research_runs set injection_flagged = coalesce(p_injection, false) where id = p_run_id and org_id = p_org_id;
  return n;
end;
$$;

-- Atomic: the chosen finding becomes CHOSEN and the other conflicting findings become REJECTED. Only unresolved CONFLICTING findings of
-- this organization and company are touched. Returns the number of findings changed.
create or replace function public.apply_conflict_resolution(p_org_id uuid, p_company_id uuid, p_chosen uuid, p_rejected uuid[])
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
begin
  update public.findings
     set resolution = case when id = p_chosen then 'CHOSEN' else 'REJECTED' end
   where org_id = p_org_id
     and company_id = p_company_id
     and label = 'CONFLICTING'
     and resolution is null
     and (id = p_chosen or id = any (coalesce(p_rejected, '{}'::uuid[])));
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.replace_company_findings(uuid, uuid, uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.replace_company_findings(uuid, uuid, uuid, jsonb, boolean) to service_role;
revoke all on function public.apply_conflict_resolution(uuid, uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.apply_conflict_resolution(uuid, uuid, uuid, uuid[]) to service_role;

-- The server writes scores (upsert on company_id): make sure the service role can, whatever the earlier grants said.
grant select, insert, update, delete on public.scores to service_role;
