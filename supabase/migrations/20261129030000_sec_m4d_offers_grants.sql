-- WS-SEC M4d (1/2): grants for offers and offer_selections (CR-007 stage 2, m4d-kickoff.md decisions 4 and 10).
-- Rule: users READ their organization's offers (the BE migration adds the SELECT policy); EVERY write is server-side (service role, organization
-- id from the verified session, ERR-CO-025). The label (GUARANTEE_LABEL) and requires_approval live inside offers.content and are set by the
-- server; if an admin could write offers through the Data API, they could store a guarantee without approval or with another label.
-- So authenticated holds SELECT only, table level (a column added later gets no write privilege), and no INSERT, UPDATE or DELETE policy exists.
-- ASSUMPTION (coordinator): the BE tables are named offers and offer_selections. This file is safe if they do not exist yet (each block
-- checks to_regclass first), and idempotent (REVOKE and GRANT can be re-run). Re-apply after the BE migration if this ran earlier.
-- Service role: offers get SELECT, INSERT, UPDATE (an edit) and DELETE (the BE function public.replace_offers replaces the offers of a kind, new ids);
-- offer_selections is insert-only history (kickoff decision 11): SELECT and INSERT only.

do $$
begin
  if to_regclass('public.offers') is not null then
    revoke all on public.offers from anon;
    revoke all on public.offers from authenticated;
    grant select on public.offers to authenticated;
    grant select, insert, update, delete on public.offers to service_role;
    comment on table public.offers is 'M4d (WS-SEC): users read own org; ALL writes server-side (service role). Guard trigger private.m4d_check_offers() checks kind, size, and the guarantee label, approval flag and conditions.';
  end if;
  if to_regclass('public.offer_selections') is not null then
    revoke all on public.offer_selections from anon;
    revoke all on public.offer_selections from authenticated;
    grant select on public.offer_selections to authenticated;
    grant select, insert on public.offer_selections to service_role;
    comment on table public.offer_selections is 'M4d (WS-SEC): insert-only selection history; users read own org; writes server-side only.';
  end if;
end
$$;
