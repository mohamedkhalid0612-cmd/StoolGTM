-- CR-018 phase F2 (WS-BE-1): the contacts table learns where a contact came from and whether it may still be written to. Four NEW columns on `outreach_contacts`, three constraints, one index and a NEW
-- guard function with its own trigger. Contract: lib/contracts/linkedin.ts (ContactView.source, added_by, do_not_contact) and lib/contracts/people.ts. Design: project-docs/cr018-kickoff.md "F2 to F4 design
-- addendum".
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after every applied file (the last one is 20261216040000_sec_cr018_draft_autopilot_guard.sql). Nothing
-- existing is dropped, renamed or rewritten: the columns have defaults, so every existing row stays valid ('person', may be written to, no closed thread, never read). The CR-016 guard
-- private.cr016_check_outreach_contacts() is NOT touched: it already keeps the organization, the cap of 10 contacts per company and the connection moves, and it never looks at who added a contact, so a
-- contact the companion's people search found (added_by null) goes through the same rules and counts to the same cap of 10. The new rules are a second function on its own trigger.
--
--   source            : 'person' (a Reviewer or Admin typed the name and the link; the default and every existing row) or 'companion_search' (the companion's people search found it; `added_by` is null).
--   do_not_contact    : true once the person asked, in a reply, to be left alone. From then on no task of CONNECT, MESSAGE, CHECK_CONNECTION or CHECK_REPLY exists for the contact (the tasks guard in
--                       20261217020000), a draft for it is never released, and the claim hands nothing out for it. It never goes back to false; a person can still REMOVE the contact (a delete is not guarded).
--   thread_closed_at  : when the conversation was closed (the person said no, or asked to be left alone, or a person closed it). A closed thread is not read again. Null while it is open.
--   reply_checked_at  : when the companion last read this conversation (any outcome). The reply step reads it to decide who is due. Null until the first read. Never goes back.
--
-- The new guard private.cr018_check_outreach_contacts() refuses: on INSERT a contact that starts with do_not_contact, a closed thread or a read time (a contact starts clean); on UPDATE a change of `source`
-- (ever), do_not_contact going back to false, a closed thread that is opened again or a read time that goes backwards or away (the last two only with another profile link: another person, the date is
-- forgotten, the same rule as last_request_at in the CR-016 guard). WHO may set do_not_contact and thread_closed_at is not decided here: only the service role has any privilege on the table (RLS on,
-- no policy, no grant to anon, authenticated or public), and the reply flow (lib/server/reply-service.ts) is its only writer.
-- NOT checked here (code only, lib/server/linkedin-*.ts, lib/server/people-service.ts, lib/server/reply-*.ts): that a search result is a real profile link and the best match for the ICP; that the name and the
-- link never enter an audit row, a log line or an error; the role of the caller. PERSONAL DATA: the name and the link of a contact found by the search are personal data like those a person typed in.
-- ASSUMPTIONS (coordinator, please check): public.outreach_contacts exists with the columns of 20261215150000_be_cr016_linkedin_tables.sql (`added_by` is nullable there: on delete set null); the schema `private`
-- exists; the trigger `outreach_contacts_guard` of 20261215170000 stays in place. SECURITY DEFINER with a fixed empty search_path (scan rule S9). Idempotent: add column if not exists, drop constraint if exists,
-- create or replace, drop trigger if exists.

-- ---------- 1. The columns ----------
alter table public.outreach_contacts add column if not exists source text not null default 'person';
alter table public.outreach_contacts add column if not exists do_not_contact boolean not null default false;
alter table public.outreach_contacts add column if not exists thread_closed_at timestamptz null;
alter table public.outreach_contacts add column if not exists reply_checked_at timestamptz null;

-- CONTACT_SOURCES in the contract. A contact the companion's search found has no person who added it.
alter table public.outreach_contacts drop constraint if exists outreach_contacts_source_chk;
alter table public.outreach_contacts add constraint outreach_contacts_source_chk check (source in ('person', 'companion_search'));
alter table public.outreach_contacts drop constraint if exists outreach_contacts_source_added_by_chk;
alter table public.outreach_contacts add constraint outreach_contacts_source_added_by_chk check (source <> 'companion_search' or added_by is null);

-- The reply step reads the open conversations of one organization, the least recently read first.
create index if not exists outreach_contacts_reply_due_idx on public.outreach_contacts (org_id, reply_checked_at) where not do_not_contact and thread_closed_at is null;

-- ---------- 2. The guard ----------
create or replace function private.cr018_check_outreach_contacts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_same_person boolean;
begin
  if v_row ->> 'source' is null or not ((v_row ->> 'source') = any (array['person', 'companion_search'])) then
    raise exception 'a contact has a source of the list' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    -- a contact starts clean: it may be written to, its conversation is open and was never read
    if (v_row ->> 'do_not_contact')::boolean is true or v_row ->> 'thread_closed_at' is not null or v_row ->> 'reply_checked_at' is not null then
      raise exception 'a contact starts with no stop, no closed conversation and no read' using errcode = '23514';
    end if;
  else
    -- where a contact came from never changes
    if v_row -> 'source' is distinct from v_old -> 'source' then
      raise exception 'contact field source cannot be changed' using errcode = '23514';
    end if;
    -- a person who asked to be left alone stays so (the contact can only be removed)
    if (v_old ->> 'do_not_contact')::boolean is true and (v_row ->> 'do_not_contact')::boolean is not true then
      raise exception 'a contact who asked to be left alone stays so' using errcode = '23514';
    end if;
    -- the closed time and the read time only move forward; another profile link is another person, and the dates are forgotten
    v_same_person := v_row ->> 'profile_url' is not distinct from v_old ->> 'profile_url';
    if v_same_person and v_old ->> 'thread_closed_at' is not null and v_row ->> 'thread_closed_at' is null then
      raise exception 'a closed conversation is not opened again' using errcode = '23514';
    end if;
    if v_same_person and v_old ->> 'reply_checked_at' is not null
      and (v_row ->> 'reply_checked_at' is null or (v_row ->> 'reply_checked_at')::timestamptz < (v_old ->> 'reply_checked_at')::timestamptz) then
      raise exception 'the time of the last read only moves forward' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.cr018_check_outreach_contacts() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.outreach_contacts') is not null then
    drop trigger if exists outreach_contacts_cr018_guard on public.outreach_contacts;
    create trigger outreach_contacts_cr018_guard
      before insert or update on public.outreach_contacts
      for each row execute function private.cr018_check_outreach_contacts();
  end if;
end
$$;
