-- CR-018 phase F2 (WS-BE-1): the queue learns two more kinds of task. FIND_CONTACTS (a people search for one company: no contact yet) and CHECK_REPLY (a read of one contact's conversation). Contract:
-- lib/contracts/linkedin.ts (TASK_KINDS, TaskView) and lib/contracts/people.ts. Design: project-docs/cr018-kickoff.md "F2 to F4 design addendum".
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after 20261217010000_be_cr018_contacts_source.sql (the contact columns the guard reads) and after the
-- applied CR-016 files. The applied files are NEVER edited: the kind constraint is dropped and added again here (this file's own change to it), and the guard function is replaced below
-- (create or replace, same name and signature, so the trigger `linkedin_tasks_guard` of 20261215170000 keeps working).
--
--   linkedin_tasks_kind_chk         : the five kinds of TASK_KINDS (it was three).
--   linkedin_tasks.contact_id       : may now be null, and only for FIND_CONTACTS (linkedin_tasks_contact_kind_chk: a search has no contact, every other task has one). The columns of a message (draft, version, hash)
--                                     stay null for the two new kinds (linkedin_tasks_message_shape_chk of 20261215150000 already says so for every kind that is not MESSAGE).
--   linkedin_tasks_open_find_key    : ONE open (queued or claimed) people search per company, whoever queues it and however fast.
--   linkedin_tasks_open_reply_key   : ONE open conversation read per contact.
--   linkedin_tasks_find_company_idx : the people step and the retry rule read the searches of one company, newest first.
--
-- The guard private.cr016_check_linkedin_tasks() is the applied text word for word plus THREE marked blocks (between the CR-018 phase F2 marker comments; tests/security/sql-policies-cr018-f2.test.ts cuts them out
-- and compares the rest with the applied function): (1) on INSERT a FIND_CONTACTS task has no contact, is QUEUED and belongs to a company of its own organization; (2) on INSERT no task of any kind is created
-- for a contact with do_not_contact, and no CHECK_REPLY for a contact whose conversation is closed; (3) a CHECK_REPLY starts QUEUED with no rule about the connection state (the service decides; a person may
-- ask by hand). The claim of a task for a contact that asked to be left alone is refused by the claim function (20261217022000). Every refusal is a check violation (23514) and names no row value.
-- NOT checked here (code only, lib/server/linkedin-queue-service.ts, companion-claim-service.ts): the role of the caller; the switches, the pause and the kill switch; that a company is not suppressed, an
-- existing client, a duplicate or on hold, and (for a search the system queues) has a known country that is not Germany; the 30-day retry rule; the 48-hour expiry of a search nobody took; that no name, link or
-- text enters an audit row.
-- ASSUMPTIONS (coordinator, please check): public.linkedin_tasks, public.outreach_contacts (with do_not_contact and thread_closed_at from 20261217010000) and public.companies exist; the trigger
-- linkedin_tasks_guard exists (20261215170000). SECURITY DEFINER with a fixed empty search_path (scan rule S9). Idempotent: drop constraint if exists, create index if not exists, create or replace.

-- ---------- 1. The table ----------
alter table public.linkedin_tasks drop constraint if exists linkedin_tasks_kind_chk;
alter table public.linkedin_tasks add constraint linkedin_tasks_kind_chk check (kind in ('CONNECT', 'CHECK_CONNECTION', 'MESSAGE', 'FIND_CONTACTS', 'CHECK_REPLY'));

alter table public.linkedin_tasks alter column contact_id drop not null;
alter table public.linkedin_tasks drop constraint if exists linkedin_tasks_contact_kind_chk;
alter table public.linkedin_tasks add constraint linkedin_tasks_contact_kind_chk check ((kind = 'FIND_CONTACTS') = (contact_id is null));

create unique index if not exists linkedin_tasks_open_find_key on public.linkedin_tasks (company_id) where kind = 'FIND_CONTACTS' and state in ('QUEUED', 'CLAIMED');
create unique index if not exists linkedin_tasks_open_reply_key on public.linkedin_tasks (contact_id) where kind = 'CHECK_REPLY' and state in ('QUEUED', 'CLAIMED');
create index if not exists linkedin_tasks_find_company_idx on public.linkedin_tasks (org_id, company_id, queued_at desc) where kind = 'FIND_CONTACTS';

-- ---------- 2. The guard, replaced ----------
create or replace function private.cr016_check_linkedin_tasks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_state text := v_row ->> 'state';
  v_kind text := v_row ->> 'kind';
  v_field text;
  v_move text;
  v_contact jsonb;
  v_draft jsonb;
  v_device jsonb;
  -- TASK_TRANSITIONS in lib/contracts/linkedin.ts: one 'FROM>TO' per edge.
  v_moves constant text[] := array[
    'QUEUED>CLAIMED',
    'QUEUED>CANCELLED',
    'WAITING_FOR_CONNECTION>QUEUED',
    'WAITING_FOR_CONNECTION>CANCELLED',
    'CLAIMED>COMPLETED',
    'CLAIMED>FAILED',
    'CLAIMED>NEEDS_PERSON',
    'CLAIMED>QUEUED'
  ];
  -- TASK_FINAL_STATES in lib/contracts/linkedin.ts.
  v_final constant text[] := array['COMPLETED', 'FAILED', 'CANCELLED', 'NEEDS_PERSON'];
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'kind', 'company_id', 'contact_id', 'draft_id', 'draft_version', 'text_hash', 'follow_up_days', 'queued_at'];
  -- The columns a foreign key sets to null when the row they point at is deleted: they may become null in any state, and a task that ended may change nothing else.
  v_nullable constant text[] := array['queued_by', 'outreach_id'];
begin
  if tg_op = 'INSERT' then
    if v_state is null or not (v_state = any (array['QUEUED', 'WAITING_FOR_CONNECTION'])) then
      raise exception 'a task starts QUEUED or WAITING_FOR_CONNECTION' using errcode = '23514';
    end if;
    if (v_row ->> 'attempts')::integer <> 0 then
      raise exception 'a task starts with no attempt' using errcode = '23514';
    end if;
    -- >>> CR-018 phase F2: a people search belongs to a company and to no contact
    if v_kind = 'FIND_CONTACTS' then
      if v_row ->> 'contact_id' is not null then
        raise exception 'a people search has no contact' using errcode = '23514';
      end if;
      if v_state <> 'QUEUED' then
        raise exception 'a people search starts queued' using errcode = '23514';
      end if;
      perform 1 from public.companies c where c.id::text = v_row ->> 'company_id' and c.org_id::text = v_row ->> 'org_id';
      if not found then
        raise exception 'a people search must belong to a company of its own organization' using errcode = '23514';
      end if;
      return new;
    end if;
    -- <<< CR-018 phase F2
    -- the contact belongs to the task's organization and company (and the company to the organization, by the contact's own guard)
    select to_jsonb(c) into v_contact from public.outreach_contacts c where c.id::text = v_row ->> 'contact_id';
    if v_contact is null
      or v_contact ->> 'org_id' is distinct from v_row ->> 'org_id'
      or v_contact ->> 'company_id' is distinct from v_row ->> 'company_id' then
      raise exception 'a task must belong to a contact of its own organization and company' using errcode = '23514';
    end if;
    -- >>> CR-018 phase F2: a person who asked to be left alone gets no task of any kind, and a closed conversation is not read again
    if (v_contact ->> 'do_not_contact')::boolean is true then
      raise exception 'a contact who asked to be left alone gets no task' using errcode = '23514';
    end if;
    if v_kind = 'CHECK_REPLY' and v_contact ->> 'thread_closed_at' is not null then
      raise exception 'a conversation that is closed is not read again' using errcode = '23514';
    end if;
    -- <<< CR-018 phase F2

    if v_kind = 'MESSAGE' then
      -- the draft exists, belongs to the same organization and company, is approved, and is the version the task names
      select to_jsonb(d) into v_draft from public.drafts d where d.id::text = v_row ->> 'draft_id';
      if v_draft is null then
        raise exception 'a message task must belong to an existing draft' using errcode = '23514';
      end if;
      if v_draft ->> 'org_id' is distinct from v_row ->> 'org_id' then
        raise exception 'a message task must belong to a draft of its own organization' using errcode = '23514';
      end if;
      if v_draft ->> 'company_id' is distinct from v_row ->> 'company_id' then
        raise exception 'a message task must belong to the company of its draft' using errcode = '23514';
      end if;
      if v_draft ->> 'state' is distinct from 'APPROVED' then
        raise exception 'only an approved draft can be queued for the companion' using errcode = '23514';
      end if;
      if (v_draft ->> 'version')::integer is distinct from (v_row ->> 'draft_version')::integer then
        raise exception 'a message task must name the approved version of its draft' using errcode = '23514';
      end if;
      if v_state = 'QUEUED' and v_contact ->> 'connection_state' is distinct from 'CONNECTED' then
        raise exception 'a message is queued only for a connected contact' using errcode = '23514';
      end if;
      if v_state = 'WAITING_FOR_CONNECTION' and not ((v_contact ->> 'connection_state') = any (array['REQUEST_QUEUED', 'REQUEST_PENDING'])) then
        raise exception 'a message waits only for a contact whose request is queued or pending' using errcode = '23514';
      end if;
    elsif v_kind = 'CONNECT' then
      if v_state <> 'QUEUED' or v_contact ->> 'connection_state' is distinct from 'REQUEST_QUEUED' then
        raise exception 'a connection request task needs a queued request on its contact' using errcode = '23514';
      end if;
    -- >>> CR-018 phase F2: a conversation read is queued; the service decides when it makes sense (a person may ask for one by hand)
    elsif v_kind = 'CHECK_REPLY' then
      if v_state <> 'QUEUED' then
        raise exception 'a conversation read starts queued' using errcode = '23514';
      end if;
    -- <<< CR-018 phase F2
    else
      if v_state <> 'QUEUED' or not ((v_contact ->> 'connection_state') = any (array['REQUEST_PENDING', 'UNKNOWN'])) then
        raise exception 'a check needs a contact whose request is pending or unknown' using errcode = '23514';
      end if;
    end if;
  else
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'task field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    -- the three foreign-key columns may become null; a task that has ended may change nothing else
    foreach v_field in array v_nullable loop
      if v_old ->> 'state' = any (v_final) and v_row -> v_field is distinct from v_old -> v_field and v_row ->> v_field is not null then
        raise exception 'task field % cannot be changed after the task ended', v_field using errcode = '23514';
      end if;
    end loop;
    if v_row -> 'queued_by' is distinct from v_old -> 'queued_by' and v_row ->> 'queued_by' is not null then
      raise exception 'task field queued_by cannot be changed' using errcode = '23514';
    end if;
    if v_old ->> 'state' = any (v_final) and (v_row - v_nullable) is distinct from (v_old - v_nullable) then
      raise exception 'a task that has ended cannot be changed' using errcode = '23514';
    end if;

    -- the state moves along the contract's edges only (staying in a state, to change its run time or its lease, is allowed)
    if v_state is distinct from v_old ->> 'state' then
      v_move := (v_old ->> 'state') || '>' || v_state;
      if not (v_move = any (v_moves)) then
        raise exception 'a task cannot move from % to %', v_old ->> 'state', v_state using errcode = '23514';
      end if;
      -- a claim: the device is paired in the task's organization and not revoked; a message is claimed only for a connected contact
      if v_state = 'CLAIMED' then
        select to_jsonb(d) into v_device from public.companion_devices d where d.id::text = v_row ->> 'device_id';
        if v_device is null or v_device ->> 'org_id' is distinct from v_row ->> 'org_id' or v_device ->> 'revoked_at' is not null then
          raise exception 'a task is claimed by a paired device of its own organization' using errcode = '23514';
        end if;
      end if;
      -- a message that was claimed for real never goes back to the queue (only a rehearsal claim, which sent nothing and has no attempt, does)
      if v_kind = 'MESSAGE' and v_old ->> 'state' = 'CLAIMED' and v_state = 'QUEUED' and v_old ->> 'rehearsed_at' is null then
        raise exception 'a message that was claimed cannot be queued again' using errcode = '23514';
      end if;
      if v_kind = 'MESSAGE' and (v_state = 'CLAIMED' or (v_state = 'QUEUED' and v_old ->> 'state' = 'WAITING_FOR_CONNECTION')) then
        select to_jsonb(c) into v_contact from public.outreach_contacts c where c.id::text = v_row ->> 'contact_id';
        if v_contact is null or v_contact ->> 'connection_state' is distinct from 'CONNECTED' then
          raise exception 'a message is claimed or queued only for a connected contact' using errcode = '23514';
        end if;
      end if;
    end if;
    -- attempts and the time of the last claim never go back
    if (v_row ->> 'attempts')::integer < (v_old ->> 'attempts')::integer then
      raise exception 'the number of attempts cannot go down' using errcode = '23514';
    end if;
    if v_old ->> 'claimed_at' is not null
      and (v_row ->> 'claimed_at' is null or (v_row ->> 'claimed_at')::timestamptz < (v_old ->> 'claimed_at')::timestamptz) then
      raise exception 'the time of the last claim cannot go back' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.cr016_check_linkedin_tasks() from public, anon, authenticated;
