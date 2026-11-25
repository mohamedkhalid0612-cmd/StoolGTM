-- WS-SEC M4 (3/3): defence in depth for server writes of scores (and the new findings column). The service role bypasses
-- RLS and a foreign key only proves a row EXISTS, not that it belongs to the same organization (see sec M3 migration 3/3,
-- which already guards findings: org of company, org and company of run). This trigger does the same for scores:
--   * scores.org_id must equal the organization of its company;
--   * scores.run_id (added by the WS-BE M4 migration), when set, must belong to the same organization and company;
--   * a score holds structured results only: criteria at most 20000 characters of JSON, summary at most 2000, reason at
--     most 300. That is room for four criteria with fact ids and one-sentence explanations, not for a page of text
--     (hard rule: findings, logs and scores never hold page text beyond the 300 character snippet).
-- run_id is read through to_jsonb(new) so the function also compiles and runs before the WS-BE column exists.
-- Idempotent (create or replace, drop trigger if exists). SECURITY DEFINER with a fixed search_path (scan rule S9).

create or replace function private.m4_check_scores_consistency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_company uuid;
  v_run uuid;
  v_row jsonb := to_jsonb(new);
begin
  select c.org_id into v_org from public.companies c where c.id = new.company_id;
  if v_org is distinct from new.org_id then
    raise exception 'scores.org_id must equal the organization of the company' using errcode = '23514';
  end if;
  v_run := nullif(v_row ->> 'run_id', '')::uuid;
  if v_run is not null then
    select r.org_id, r.company_id into v_org, v_company from public.research_runs r where r.id = v_run;
    if v_org is distinct from new.org_id or v_company is distinct from new.company_id then
      raise exception 'scores.run_id must belong to the same organization and company' using errcode = '23514';
    end if;
  end if;
  if length(new.criteria::text) > 20000 or length(new.summary::text) > 2000 or length(coalesce(v_row ->> 'reason', '')) > 300 then
    raise exception 'score too large: a score never holds page text' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.m4_check_scores_consistency() from public, anon, authenticated;

drop trigger if exists scores_org_consistency on public.scores;
create trigger scores_org_consistency
  before insert or update on public.scores
  for each row execute function private.m4_check_scores_consistency();
