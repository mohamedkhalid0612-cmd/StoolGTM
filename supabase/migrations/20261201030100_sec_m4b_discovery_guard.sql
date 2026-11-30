-- WS-SEC M4b (2/2): guard triggers on discovery_runs and discovery_candidates, defence in depth for server writes (CR-006, kickoff decisions 7, 11, 13).
-- The service role bypasses RLS and application code can have a bug, so the database refuses what must never be stored, whoever writes:
--   candidates: a source_url and a quote (provenance, FR-DSC-2), a non-empty domain, a rank from 1 to 25 (SHORTLIST_SIZE), run and org agree;
--               research_started needs a CONFIRMED run and a company that was not removed (nothing is researched before the confirmation, D-16);
--               on update the identity and provenance fields (run, org, rank, domain, name, source_url, quote) never change;
--               a removed candidate cannot be marked as researched, and research_started cannot go back to false.
--   runs:       a known status, at most 4 queries, a CONFIRMED run has confirmed_at; org, icp_version and offer_id never change.
-- NOT checked here (code only): that the quote contains a matched criterion term, the filter lists, the fit counts.
-- Reads through to_jsonb(new) and to_jsonb(old), so it compiles and runs whatever the BE column set is (an absent column is null).
-- If the BE tables are missing the functions are still created and the triggers are attached later by re-running this file
-- (idempotent: create or replace, drop trigger if exists). SECURITY DEFINER with a fixed search_path (scan rule S9).
-- ASSUMPTION (coordinator): columns as in the kickoff: discovery_runs (id, org_id, icp_version, offer_id, status, queries jsonb, confirmed_at),
-- discovery_candidates (id, run_id, org_id, rank, name, domain, source_url, quote, removed, company_id, research_started).

create or replace function private.m4b_check_discovery_candidates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_rank int;
  v_run jsonb;
  v_field text;
begin
  if v_row ->> 'source_url' is null or length(btrim(v_row ->> 'source_url')) = 0 then
    raise exception 'a candidate needs a source url' using errcode = '23514';
  end if;
  if v_row ->> 'quote' is null or length(btrim(v_row ->> 'quote')) = 0 then
    raise exception 'a candidate needs a quote' using errcode = '23514';
  end if;
  if v_row ->> 'domain' is null or length(btrim(v_row ->> 'domain')) = 0 then
    raise exception 'a candidate needs a domain' using errcode = '23514';
  end if;
  begin
    v_rank := (v_row ->> 'rank')::int;
  exception when others then
    v_rank := null;
  end;
  if v_rank is null or v_rank < 1 or v_rank > 25 then
    raise exception 'a candidate rank must be from 1 to 25' using errcode = '23514';
  end if;

  select to_jsonb(r) into v_run from public.discovery_runs r where r.id::text = v_row ->> 'run_id';
  if v_run is null then
    raise exception 'a candidate must belong to an existing run' using errcode = '23514';
  end if;
  if v_run ->> 'org_id' is distinct from v_row ->> 'org_id' then
    raise exception 'a candidate must carry the organization of its run' using errcode = '23514';
  end if;

  if coalesce((v_row ->> 'research_started')::boolean, false) then
    if v_run ->> 'status' is distinct from 'CONFIRMED' then
      raise exception 'research can start only after the shortlist is confirmed' using errcode = '23514';
    end if;
    if coalesce((v_row ->> 'removed')::boolean, false) then
      raise exception 'a removed candidate is never researched' using errcode = '23514';
    end if;
    if v_row ->> 'company_id' is null then
      raise exception 'research starts only for a company that was created' using errcode = '23514';
    end if;
  end if;

  if v_old is not null then
    foreach v_field in array array['run_id', 'org_id', 'rank', 'domain', 'name', 'source_url', 'quote'] loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'candidate field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    if coalesce((v_old ->> 'research_started')::boolean, false) and not coalesce((v_row ->> 'research_started')::boolean, false) then
      raise exception 'research_started cannot be reset' using errcode = '23514';
    end if;
    if coalesce((v_old ->> 'research_started')::boolean, false) and coalesce((v_row ->> 'removed')::boolean, false) then
      raise exception 'a researched candidate cannot be removed' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.m4b_check_discovery_candidates() from public, anon, authenticated;

create or replace function private.m4b_check_discovery_runs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_field text;
begin
  if v_row ->> 'status' is null or v_row ->> 'status' not in ('SEARCHING', 'SHORTLISTED', 'CONFIRMED', 'FAILED') then
    raise exception 'discovery run status must be SEARCHING, SHORTLISTED, CONFIRMED or FAILED' using errcode = '23514';
  end if;
  if v_row -> 'queries' is not null and jsonb_typeof(v_row -> 'queries') <> 'null'
     and (jsonb_typeof(v_row -> 'queries') <> 'array' or jsonb_array_length(v_row -> 'queries') > 4) then
    raise exception 'a run sends at most 4 queries' using errcode = '23514';
  end if;
  if v_row ->> 'status' = 'CONFIRMED' and v_row ->> 'confirmed_at' is null then
    raise exception 'a confirmed run needs confirmed_at' using errcode = '23514';
  end if;
  if v_old is not null then
    foreach v_field in array array['org_id', 'icp_version', 'offer_id'] loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'run field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    if v_old ->> 'status' = 'CONFIRMED' and v_row ->> 'status' <> 'CONFIRMED' then
      raise exception 'a confirmed run stays confirmed' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.m4b_check_discovery_runs() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.discovery_runs') is not null then
    drop trigger if exists discovery_runs_m4b_guard on public.discovery_runs;
    create trigger discovery_runs_m4b_guard
      before insert or update on public.discovery_runs
      for each row execute function private.m4b_check_discovery_runs();
  end if;
  if to_regclass('public.discovery_candidates') is not null and to_regclass('public.discovery_runs') is not null then
    drop trigger if exists discovery_candidates_m4b_guard on public.discovery_candidates;
    create trigger discovery_candidates_m4b_guard
      before insert or update on public.discovery_candidates
      for each row execute function private.m4b_check_discovery_candidates();
  end if;
end
$$;
