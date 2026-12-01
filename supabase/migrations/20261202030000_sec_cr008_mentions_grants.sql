-- WS-SEC CR-008 (1/2): grants for company_mentions and company_social_links (CR-008 Phase 1, cr008-kickoff.md decisions 1, 7 and 12).
-- Rule: users READ their organization's mentions and social links (the BE migration adds the SELECT policies); EVERY write is server-side
-- (service role, organization id from the verified session, ERR-CO-025). A member who could write these tables through the Data API could plant a
-- "public mention" (a snippet the search never returned, a personal profile, a link to anywhere) that the page then shows as a public search result.
-- So authenticated holds SELECT only, table level (a column added later gets no write privilege), and no INSERT, UPDATE or DELETE policy exists.
-- Service role: SELECT and INSERT only. Rows are insert-only per run (the guard trigger of file 2/2 also refuses every change); a retry of a run
-- writes under a new run id. No UPDATE and no DELETE: mentions are history of what a run found; the cascade from the organization, company or run
-- still deletes them (it runs as the table owner). If WS-BE needs a delete for an idempotent save, tell WS-SEC: it is a reviewed grant, not a default.
-- ASSUMPTION (coordinator): the BE tables are named company_mentions and company_social_links with the kickoff column names. Each block checks
-- to_regclass first and the file is idempotent (REVOKE and GRANT can be re-run). Re-apply after the BE migration if this ran earlier.

do $$
begin
  if to_regclass('public.company_mentions') is not null then
    revoke all on public.company_mentions from anon;
    revoke all on public.company_mentions from authenticated;
    grant select on public.company_mentions to authenticated;
    revoke all on public.company_mentions from service_role;
    grant select, insert on public.company_mentions to service_role;
    comment on table public.company_mentions is 'CR-008 (WS-SEC): users read own org; ALL writes server-side, insert-only. Public search snippets, untrusted text (shown as text, never HTML, never logged). Guard trigger private.cr008_check_company_mentions().';
  end if;
  if to_regclass('public.company_social_links') is not null then
    revoke all on public.company_social_links from anon;
    revoke all on public.company_social_links from authenticated;
    grant select on public.company_social_links to authenticated;
    revoke all on public.company_social_links from service_role;
    grant select, insert on public.company_social_links to service_role;
    comment on table public.company_social_links is 'CR-008 (WS-SEC): users read own org; ALL writes server-side, insert-only. Links the company lists on its own website; never fetched. Guard trigger private.cr008_check_company_social_links().';
  end if;
end
$$;
