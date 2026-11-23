-- WS-SEC M1 (4/4): make audit_events truly append-only (FR-LOG-1), even for the table owner and service_role.
-- Privileges are already revoked (migration 3/4). Triggers are the second layer: they fire for every role.
-- One narrow exception: the foreign keys use ON DELETE SET NULL (org_id, actor). When an organization or user is
-- deleted, Postgres nulls those columns. That single transition (value -> null, nothing else changed) is allowed
-- so account deletion still works; the event itself is never altered or removed.
-- Idempotent: functions are replaced and triggers dropped before creation.

create or replace function private.audit_events_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'org_id' - 'actor') = (to_jsonb(old) - 'org_id' - 'actor')
       and (new.org_id is null or new.org_id = old.org_id)
       and (new.actor is null or new.actor = old.actor) then
      return new;
    end if;
    raise exception 'audit_events is append-only: UPDATE is not allowed' using errcode = '42501';
  elsif tg_op = 'DELETE' then
    raise exception 'audit_events is append-only: DELETE is not allowed' using errcode = '42501';
  end if;
  raise exception 'audit_events is append-only: % is not allowed', tg_op using errcode = '42501';
end;
$$;

revoke all on function private.audit_events_guard() from public, anon, authenticated;

drop trigger if exists audit_events_no_update_delete on public.audit_events;
create trigger audit_events_no_update_delete
  before update or delete on public.audit_events
  for each row execute function private.audit_events_guard();

drop trigger if exists audit_events_no_truncate on public.audit_events;
create trigger audit_events_no_truncate
  before truncate on public.audit_events
  for each statement execute function private.audit_events_guard();
