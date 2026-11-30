-- WS-SEC M4b audit follow-up (guard 2): a state machine for runs and candidates (coordinator review of the applied guard, 20261201030100).
-- New file; the applied migrations are not edited. Both functions are replaced with create or replace, so the triggers already attached to
-- discovery_runs and discovery_candidates keep working (no trigger is created here).
--   runs:       status moves only SEARCHING -> SHORTLISTED or FAILED, and SHORTLISTED -> CONFIRMED; FAILED and CONFIRMED never change status;
--               CONFIRMED needs confirmed_at, confirmed_at exists only on a CONFIRMED run and never changes once set.
--   candidates: INSERT only into a run that is SEARCHING.
--               `removed` can change only while the run is SHORTLISTED (closes the remove-versus-confirm race: the run row is read FOR SHARE,
--               so a concurrent confirm, which updates the run row, waits for the remove to finish and the remove sees the committed status).
--               gate_result and company_id are written only from NULL, only on a CONFIRMED run, and never changed or reset after.
--               company_id must belong to the same organization as the candidate (companies.org_id).
--               research_started = true needs gate_result = 'ACCEPTED', a company_id, a CONFIRMED run and removed = false; it cannot be reset.
-- Still refused as before: empty source_url, quote or domain; rank outside 1 to 25; run or organization mismatch; changes to run, org, rank,
-- domain, name, source_url or quote.
-- Reads through to_jsonb(new) / to_jsonb(old). SECURITY DEFINER with a fixed search_path (scan rule S9).
-- NOT done here: DELETE on discovery_candidates stays as granted by the BE migration (see project-docs/security/findings.md SEC-F33).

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
  v_from text;
  v_to text := v_row ->> 'status';
begin
  if v_to is null or v_to not in ('SEARCHING', 'SHORTLISTED', 'CONFIRMED', 'FAILED') then
    raise exception 'discovery run status must be SEARCHING, SHORTLISTED, CONFIRMED or FAILED' using errcode = '23514';
  end if;
  if v_row -> 'queries' is not null and jsonb_typeof(v_row -> 'queries') <> 'null'
     and (jsonb_typeof(v_row -> 'queries') <> 'array' or jsonb_array_length(v_row -> 'queries') > 4) then
    raise exception 'a run sends at most 4 queries' using errcode = '23514';
  end if;
  if v_to = 'CONFIRMED' and v_row ->> 'confirmed_at' is null then
    raise exception 'a confirmed run needs confirmed_at' using errcode = '23514';
  end if;
  if v_to <> 'CONFIRMED' and v_row ->> 'confirmed_at' is not null then
    raise exception 'only a confirmed run has confirmed_at' using errcode = '23514';
  end if;
  if v_old is not null then
    foreach v_field in array array['org_id', 'icp_version', 'offer_id'] loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'run field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    v_from := v_old ->> 'status';
    if v_from is distinct from v_to and not (
         (v_from = 'SEARCHING' and v_to in ('SHORTLISTED', 'FAILED'))
         or (v_from = 'SHORTLISTED' and v_to = 'CONFIRMED')
       ) then
      raise exception 'a discovery run cannot go from % to %', v_from, v_to using errcode = '23514';
    end if;
    if v_old ->> 'confirmed_at' is not null and v_row ->> 'confirmed_at' is distinct from v_old ->> 'confirmed_at' then
      raise exception 'confirmed_at cannot be changed' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.m4b_check_discovery_runs() from public, anon, authenticated;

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
  v_status text;
  v_field text;
  v_company_org text;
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

  -- FOR SHARE: a concurrent status change of the run (the confirm) waits for this statement, and this statement sees the committed status.
  select to_jsonb(r) into v_run from public.discovery_runs r where r.id::text = v_row ->> 'run_id' for share;
  if v_run is null then
    raise exception 'a candidate must belong to an existing run' using errcode = '23514';
  end if;
  if v_run ->> 'org_id' is distinct from v_row ->> 'org_id' then
    raise exception 'a candidate must carry the organization of its run' using errcode = '23514';
  end if;
  v_status := v_run ->> 'status';

  if v_old is null then
    if v_status is distinct from 'SEARCHING' then
      raise exception 'candidates can be added only while the run is searching' using errcode = '23514';
    end if;
    if coalesce((v_row ->> 'removed')::boolean, false)
       or v_row ->> 'gate_result' is not null or v_row ->> 'company_id' is not null
       or coalesce((v_row ->> 'research_started')::boolean, false) then
      raise exception 'a new candidate carries no outcome' using errcode = '23514';
    end if;
  else
    foreach v_field in array array['run_id', 'org_id', 'rank', 'domain', 'name', 'source_url', 'quote'] loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'candidate field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    if v_row -> 'removed' is distinct from v_old -> 'removed' and v_status is distinct from 'SHORTLISTED' then
      raise exception 'a candidate can be removed or brought back only while the run is shortlisted' using errcode = '23514';
    end if;
    foreach v_field in array array['gate_result', 'company_id'] loop
      if v_row -> v_field is distinct from v_old -> v_field then
        if v_old ->> v_field is not null then
          raise exception 'candidate field % is written once and cannot change', v_field using errcode = '23514';
        end if;
        if v_status is distinct from 'CONFIRMED' then
          raise exception 'candidate field % is written only after the confirmation', v_field using errcode = '23514';
        end if;
      end if;
    end loop;
    if coalesce((v_old ->> 'research_started')::boolean, false) and not coalesce((v_row ->> 'research_started')::boolean, false) then
      raise exception 'research_started cannot be reset' using errcode = '23514';
    end if;
    if coalesce((v_old ->> 'research_started')::boolean, false) and coalesce((v_row ->> 'removed')::boolean, false) then
      raise exception 'a researched candidate cannot be removed' using errcode = '23514';
    end if;
  end if;

  if v_row ->> 'company_id' is not null then
    select c.org_id::text into v_company_org from public.companies c where c.id::text = v_row ->> 'company_id';
    if v_company_org is distinct from v_row ->> 'org_id' then
      raise exception 'the company must belong to the organization of the candidate' using errcode = '23514';
    end if;
  end if;

  if coalesce((v_row ->> 'research_started')::boolean, false) then
    if v_status is distinct from 'CONFIRMED' then
      raise exception 'research can start only after the shortlist is confirmed' using errcode = '23514';
    end if;
    if coalesce((v_row ->> 'removed')::boolean, false) then
      raise exception 'a removed candidate is never researched' using errcode = '23514';
    end if;
    if v_row ->> 'gate_result' is distinct from 'ACCEPTED' then
      raise exception 'research starts only for a candidate the gates accepted' using errcode = '23514';
    end if;
    if v_row ->> 'company_id' is null then
      raise exception 'research starts only for a company that was created' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.m4b_check_discovery_candidates() from public, anon, authenticated;
