-- M4d offers and selection (WS-BE, CR-007 stage 2). New tables only; nothing existing is changed.
-- Contract: lib/contracts/offers.ts. Rules: project-docs/m4d-kickoff.md decisions 9, 10, 11.
--   offers           : three rows per organization and ICP version (one per kind). `content` holds the offer without the columns below.
--   offer_selections : INSERT-ONLY history of choices. The current choice of an ICP version is its newest row.
-- Users only READ these tables (members of the organization). Every write is made by the server with the service role, scoped by the
-- verified organization id (ERR-CO-025, rls-matrix.md): there is no user insert, update or delete grant or policy. The label and the approval
-- flag inside `content` are set by the server. WS-SEC reviews the grants and adds the guard trigger on `offers` (kind, content size, risk reversal).

create table if not exists public.offers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  icp_version integer not null check (icp_version >= 1),
  kind text not null check (kind in ('NO_BRAINER_A', 'NO_BRAINER_B', 'REGULAR')),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  status text not null default 'DRAFT' check (status in ('DRAFT', 'EDITED')),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Offers belong to one ICP version: one offer per kind for each organization and version.
  unique (org_id, icp_version, kind)
);

-- offer_id is NOT a foreign key on purpose: regenerating a kind replaces its offer row (new id), and the history of choices must stay.
create table if not exists public.offer_selections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  icp_version integer not null check (icp_version >= 1),
  offer_id uuid not null,
  offer_kind text not null check (offer_kind in ('NO_BRAINER_A', 'NO_BRAINER_B', 'REGULAR')),
  selected_by uuid references auth.users (id),
  selected_at timestamptz not null default clock_timestamp()
);

create index if not exists offer_selections_org_version_idx on public.offer_selections (org_id, icp_version, selected_at desc);

alter table public.offers enable row level security;
alter table public.offer_selections enable row level security;

drop policy if exists offers_select_own_org on public.offers;
create policy offers_select_own_org on public.offers
  for select to authenticated
  using (org_id = (select private.current_org_id()));

drop policy if exists offer_selections_select_own_org on public.offer_selections;
create policy offer_selections_select_own_org on public.offer_selections
  for select to authenticated
  using (org_id = (select private.current_org_id()));

revoke all on public.offers, public.offer_selections from anon, authenticated;
grant select on public.offers, public.offer_selections to authenticated;
grant select, insert, update, delete on public.offers to service_role;
grant select, insert on public.offer_selections to service_role;

-- Atomic: the offers of the given kinds for this ICP version are replaced by the new ones (new ids, so a selection of a regenerated
-- offer no longer counts). p_rows is a jsonb array of {kind, content}. Called by the server with the service role only.
create or replace function public.replace_offers(p_org_id uuid, p_icp_version integer, p_kinds text[], p_rows jsonb, p_created_by uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
begin
  delete from public.offers where org_id = p_org_id and icp_version = p_icp_version and kind = any (p_kinds);
  insert into public.offers (org_id, icp_version, kind, content, status, created_by)
  select p_org_id, p_icp_version, r.kind, r.content, 'DRAFT', p_created_by
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(kind text, content jsonb)
  where r.kind = any (p_kinds);
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.replace_offers(uuid, integer, text[], jsonb, uuid) from public, anon, authenticated;
grant execute on function public.replace_offers(uuid, integer, text[], jsonb, uuid) to service_role;

comment on table public.offers is 'M4d (WS-BE): three AI-drafted offers per organization and ICP version; users read own org; the server writes (service role); the label and the approval flag are set by the server.';
comment on table public.offer_selections is 'M4d (WS-BE): insert-only history of chosen offers; the newest row of an ICP version is its current choice; no offer text.';
