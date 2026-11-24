-- WS-SEC M2 (3/3): an import's attestation is evidence (FR-IMP-4, AC04) and must never change afterwards.
-- The server (service_role) updates counts and status while an import runs, but who attested, when, in which
-- organization and which row the job is can never be rewritten, and an import job is never deleted by a role
-- that bypasses RLS. Triggers fire for every role, including service_role. Idempotent.

create or replace function private.import_jobs_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Rows may only disappear through the organization's own ON DELETE CASCADE (account deletion).
    if exists (select 1 from public.organizations o where o.id = old.org_id) then
      raise exception 'import_jobs: DELETE is not allowed (attestation evidence)' using errcode = '42501';
    end if;
    return old;
  end if;
  if new.id is distinct from old.id
     or new.org_id is distinct from old.org_id
     or new.attested_by is distinct from old.attested_by
     or new.attested_at is distinct from old.attested_at
     or new.created_at is distinct from old.created_at then
    raise exception 'import_jobs: attestation fields are immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.import_jobs_guard() from public, anon, authenticated;

drop trigger if exists import_jobs_guard_update_delete on public.import_jobs;
create trigger import_jobs_guard_update_delete
  before update or delete on public.import_jobs
  for each row execute function private.import_jobs_guard();
