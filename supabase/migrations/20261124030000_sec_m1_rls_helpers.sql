-- WS-SEC M1 (1/4): RLS helper functions. NFR-SEC-1, AC30.
-- Helpers live in schema "private", which is NOT exposed through the Data API, so clients cannot call them
-- as RPC. They are SECURITY DEFINER (they must read memberships without going through its own policies, which
-- would recurse) with a FIXED empty search_path, so no one can hijack them with a look-alike object.
-- They return only facts about the CALLING user (auth.uid()); they can never reveal another user's data.
-- Idempotent: safe to re-run.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- The organization the calling user actively belongs to, or null (not signed in, invited only, removed, or the
-- organization is deleted). FR-ORG-1: a user belongs to exactly one organization (unique index on memberships).
create or replace function private.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.org_id
  from public.memberships m
  join public.organizations o on o.id = m.org_id
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and o.status <> 'deleted'
  limit 1
$$;

-- True when the calling user holds the given role in their active organization. Unknown roles are always false.
create or replace function private.has_role(required_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select required_role = any (m.roles)
    from public.memberships m
    join public.organizations o on o.id = m.org_id
    where m.user_id = (select auth.uid())
      and m.status = 'active'
      and o.status <> 'deleted'
    limit 1
  ), false)
$$;

-- Only signed-in users (and the server) may execute the helpers; anon and public may not.
revoke all on function private.current_org_id() from public, anon;
revoke all on function private.has_role(text) from public, anon;
grant execute on function private.current_org_id() to authenticated, service_role;
grant execute on function private.has_role(text) to authenticated, service_role;
