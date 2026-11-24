-- WS-SEC M3 (3/3): defence in depth for server writes. The service role bypasses RLS and foreign keys only prove a
-- referenced row EXISTS, not that it belongs to the same organization. A server bug (or a wrong org id taken from
-- the wrong place) could therefore attach a run to another organization's company, or a log line or finding to
-- another organization's run. This trigger makes the database refuse that for every role (NFR-SEC-1/2).
-- It also caps what one run-log line may hold, as a last backstop for FR-LOG-5 (no page text in a log):
-- event up to 100 characters, url up to 2000 (same limits as RunLogEntryView in lib/contracts/run.ts),
-- details up to 4000 characters of JSON. That is room for counts, a host or a reason, not for a page.
-- Idempotent (create or replace, drop trigger if exists). SECURITY DEFINER with a fixed search_path (scan rule S9).

create or replace function private.m3_check_org_consistency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_company uuid;
begin
  if tg_table_name = 'research_runs' then
    select c.org_id into v_org from public.companies c where c.id = new.company_id;
    if v_org is distinct from new.org_id then
      raise exception 'research_runs.org_id must equal the organization of the company' using errcode = '23514';
    end if;
  elsif tg_table_name = 'run_log_entries' then
    select r.org_id into v_org from public.research_runs r where r.id = new.run_id;
    if v_org is distinct from new.org_id then
      raise exception 'run_log_entries.org_id must equal the organization of the run' using errcode = '23514';
    end if;
    if length(new.event) > 100 or length(coalesce(new.url, '')) > 2000 or length(new.details::text) > 4000 then
      raise exception 'run log entry too large: a log line never holds page text (FR-LOG-5)' using errcode = '23514';
    end if;
  elsif tg_table_name = 'findings' then
    select c.org_id into v_org from public.companies c where c.id = new.company_id;
    if v_org is distinct from new.org_id then
      raise exception 'findings.org_id must equal the organization of the company' using errcode = '23514';
    end if;
    if new.run_id is not null then
      select r.org_id, r.company_id into v_org, v_company from public.research_runs r where r.id = new.run_id;
      if v_org is distinct from new.org_id or v_company is distinct from new.company_id then
        raise exception 'findings.run_id must belong to the same organization and company' using errcode = '23514';
      end if;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.m3_check_org_consistency() from public, anon, authenticated;

drop trigger if exists research_runs_org_consistency on public.research_runs;
create trigger research_runs_org_consistency
  before insert or update of org_id, company_id on public.research_runs
  for each row execute function private.m3_check_org_consistency();

drop trigger if exists run_log_entries_org_consistency on public.run_log_entries;
create trigger run_log_entries_org_consistency
  before insert or update on public.run_log_entries
  for each row execute function private.m3_check_org_consistency();

drop trigger if exists findings_org_consistency on public.findings;
create trigger findings_org_consistency
  before insert or update of org_id, company_id, run_id on public.findings
  for each row execute function private.m3_check_org_consistency();
