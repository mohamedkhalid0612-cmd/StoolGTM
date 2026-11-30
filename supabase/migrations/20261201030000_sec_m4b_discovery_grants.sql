-- WS-SEC M4b (1/2): grants for discovery_runs and discovery_candidates (CR-006, m4b-kickoff.md decisions 11, 12 and 13).
-- Rule: users READ their organization's runs and candidates (the BE migration adds the SELECT policies); EVERY write is server-side (service role,
-- organization id from the verified session, ERR-CO-025). If a member could write candidates through the Data API they could set gate_result,
-- company_id or research_started (a forged "research already started"), change the rank, or plant a candidate the filters never saw.
-- So authenticated holds SELECT only, table level (a column added later gets no write privilege), and no INSERT, UPDATE or DELETE policy exists.
-- ASSUMPTION (coordinator): the BE tables are named discovery_runs and discovery_candidates. Each block checks to_regclass first, and the file
-- is idempotent (REVOKE and GRANT can be re-run). Re-apply after the BE migration if this ran earlier.
-- Service role: SELECT, INSERT, UPDATE on both (the run changes status, the candidate changes removed, gate_result, company_id, research_started).
-- No DELETE: candidates and runs are history; cascade deletes from the organization still work (they run as the table owner).

do $$
begin
  if to_regclass('public.discovery_runs') is not null then
    revoke all on public.discovery_runs from anon;
    revoke all on public.discovery_runs from authenticated;
    grant select on public.discovery_runs to authenticated;
    grant select, insert, update on public.discovery_runs to service_role;
    comment on table public.discovery_runs is 'M4b (WS-SEC): users read own org; ALL writes server-side (service role). Guard trigger private.m4b_check_discovery_runs().';
  end if;
  if to_regclass('public.discovery_candidates') is not null then
    revoke all on public.discovery_candidates from anon;
    revoke all on public.discovery_candidates from authenticated;
    grant select on public.discovery_candidates to authenticated;
    grant select, insert, update on public.discovery_candidates to service_role;
    comment on table public.discovery_candidates is 'M4b (WS-SEC): users read own org; ALL writes server-side. Public company text only (no person data). Guard trigger private.m4b_check_discovery_candidates().';
  end if;
end
$$;
