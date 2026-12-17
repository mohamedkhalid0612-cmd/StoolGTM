-- CR-016 phase E1 (WS-SEC, written by WS-BE in the WS-SEC block for review): the LinkedIn companion's tables. Deny-by-default grants, the guard triggers, and a NEW version of the CR-015 outreach guard
-- that learns one rule about `source` (project-docs/cr016-kickoff.md "Phase E1 design" E1.2 and E1.5; lib/contracts/linkedin.ts; lib/contracts/outreach.ts OUTREACH_SOURCES).
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after 20261215150000_be_cr016_linkedin_tables.sql (the tables) and after phase C's
-- 20261215090000_sec_cr015_campaigns_guard.sql (the function it replaces). Every function reads its columns through to_jsonb(new) / to_jsonb(old), and the grants and triggers sit behind to_regclass,
-- so the file compiles when a table is not there yet and re-running it attaches what is missing.
--
-- Principle (same as drafts, outreach_messages and campaigns, ERR-CO-025): THE SERVER READS AND WRITES, A SIGNED-IN USER DOES NEITHER. Every table is deny-by-default for `anon` and `authenticated`: row
-- level security is on, there is NO policy of any kind, and no table privilege goes to either role or to PUBLIC. The service role bypasses RLS and application code can have a bug, so the guards below refuse
-- what must never be stored, whoever writes (defence in depth). No function here is executable by anon, authenticated or public (the two RPCs of the tables file are restated at the end).
--
-- What the guards refuse:
--   outreach_contacts
--     INSERT  a state that is not in the list or not NOT_CONNECTED (a contact starts unconnected, with no request); a company of ANOTHER organization or one that does not exist; an eleventh contact of
--             a company (the company row is locked FOR UPDATE first, so two inserts at the same moment are counted one after the other).
--     UPDATE  a change of id, org_id, company_id or created_at (ever); a change of added_by (it may only become null: the foreign key does that when the account is deleted); a connection move that is
--             not in the list below, and a move whose connection_changed_at is missing or EARLIER than the old one (equal is allowed: one request makes two moves at the same instant, UNKNOWN to NOT_CONNECTED to REQUEST_QUEUED, and its rollback writes the same instant); a last_request_at that goes backwards or is cleared, unless the profile link changed in the same statement (another
--             person: the date is forgotten).
--     The list below is the UNION of the moves the server makes (CONNECTION_SERVER_EDGES) and the moves a person makes (PERSON_CONNECTION_TARGETS, never from REQUEST_QUEUED): the guard cannot know who
--     writes, so the service decides WHO may make a move and the database refuses the rest. A test compares this list with the contract in both directions.
--   companion_devices
--     INSERT  a device that is already revoked.   UPDATE  a change of id, org_id, label, token_hash or created_at; a change of paired_by (null only); a revoked device that is changed back or revoked again.
--   companion_pairings
--     INSERT  a code that is already used.   UPDATE  a change of id, org_id, code_hash, created_at or expires_at; a change of created_by (null only); a used code that is changed.
--   linkedin_settings
--     BOTH    a time zone that the database does not know (pg_timezone_names), when it is new or changed; UPDATE: a change of org_id. (The numbers, the window and the pause pairing are table constraints
--             in 20261215150000.)
--   linkedin_tasks
--     INSERT  a state other than QUEUED or WAITING_FOR_CONNECTION, or attempts other than 0; a contact that is not in the task's organization and company; a CONNECT task unless the contact is REQUEST_QUEUED;
--             a CHECK_CONNECTION task unless the contact is REQUEST_PENDING or UNKNOWN; a MESSAGE task unless its draft exists in the same organization and company, is APPROVED and is at the version the task
--             names, a QUEUED message unless the contact is CONNECTED, a WAITING message unless the contact is REQUEST_QUEUED or REQUEST_PENDING.
--     UPDATE  a change of id, org_id, kind, company_id, contact_id, draft_id, draft_version, text_hash, follow_up_days or queued_at (ever); a change of queued_by (null only); ANY change to a task that has
--             ended (COMPLETED, FAILED, CANCELLED, NEEDS_PERSON), except that queued_by and outreach_id may become null (the foreign keys do that; a device or a draft deletes its tasks instead); a state move that TASK_TRANSITIONS in the contract
--             does not allow (v_moves below is that table, one 'FROM>TO' per edge; a test compares the two in both directions); attempts that go down; claimed_at that goes backwards or is cleared; a claim by a
--             device that is not paired in the task's organization or is revoked; a claim of a message unless its contact is CONNECTED; a waiting message that becomes QUEUED unless its contact is CONNECTED;
--             a MESSAGE that was claimed for real (not a rehearsal) going back to QUEUED: it may already be in the person's inbox, so it ends NEEDS_PERSON (DELIVERY_UNKNOWN) and is never handed out twice.
--   outreach_messages (the replaced guard): see section 7. The one added rule: `source` never changes, and a row with source 'companion' needs a CLAIMED MESSAGE task for the same draft in the same organization.
-- NOT checked here (code only, lib/server/linkedin-*.ts and lib/server/companion-*.ts): the role of the caller; the feature switch, the pause and the kill switch; the company gate; that a draft is at its newest
-- version and its text fits; the sending window and the weekday rule; the 90-day rule; the limits (they are counted again inside linkedin_claim_task); that no name, link, text, token or code enters an audit row.
-- ASSUMPTIONS (coordinator, please check against 20261215150000): the tables and columns named there exist; public.drafts has id, org_id, company_id, state and version; public.companies has id and org_id;
-- the schema `private` exists (created by earlier migrations); the foreign keys named in the tables file set `queued_by`, `outreach_id`, `added_by`, `paired_by`, `created_by` and `updated_by` to
-- null when the row they point at is deleted (the guards let those columns go to null only). A delete is not guarded here: the retention job and the data-subject runbook (M6) remove rows. The function
-- private.cr015_check_outreach_messages() is NEVER edited in an applied file: section 7 replaces it (create or replace, same name, same signature) with the phase C text plus one marked block.
-- SECURITY DEFINER with a fixed empty search_path (scan rule S9). Idempotent: grants can be re-run, create or replace, drop trigger if exists.

-- ---------- 1. Grants: no signed-in read, no signed-in write; the server does both ----------
do $$
begin
  if to_regclass('public.outreach_contacts') is not null then
    alter table public.outreach_contacts enable row level security;   -- stated again so this file stands alone
    revoke all on public.outreach_contacts from public;
    revoke all on public.outreach_contacts from anon;
    revoke all on public.outreach_contacts from authenticated;
    revoke all on public.outreach_contacts from service_role;
    grant select, insert, update, delete on public.outreach_contacts to service_role;
    comment on table public.outreach_contacts is 'CR-016 (WS-SEC): deny-by-default for every signed-in user (RLS on, no policy, no table privilege for anon, authenticated or public); every read and write is server-side (service role, organization id from the verified session). PERSONAL DATA (a name and a profile link a person typed in): never in an audit row or a log line. Guard trigger private.cr016_check_outreach_contacts() keeps the organization, the cap of 10 per company and the connection moves consistent.';
  end if;
  if to_regclass('public.companion_devices') is not null then
    alter table public.companion_devices enable row level security;
    revoke all on public.companion_devices from public;
    revoke all on public.companion_devices from anon;
    revoke all on public.companion_devices from authenticated;
    revoke all on public.companion_devices from service_role;
    grant select, insert, update on public.companion_devices to service_role;
    comment on table public.companion_devices is 'CR-016 (WS-SEC): deny-by-default for every signed-in user; server only. token_hash is a SHA-256, never the token. Guard trigger private.cr016_check_companion_devices() keeps the identity columns fixed and a revoked device revoked.';
  end if;
  if to_regclass('public.companion_pairings') is not null then
    alter table public.companion_pairings enable row level security;
    revoke all on public.companion_pairings from public;
    revoke all on public.companion_pairings from anon;
    revoke all on public.companion_pairings from authenticated;
    revoke all on public.companion_pairings from service_role;
    grant select, insert, update, delete on public.companion_pairings to service_role;
    comment on table public.companion_pairings is 'CR-016 (WS-SEC): deny-by-default for every signed-in user; server only. code_hash is a SHA-256, never the code. Guard trigger private.cr016_check_companion_pairings() keeps the identity columns fixed and a used code used.';
  end if;
  if to_regclass('public.companion_pairing_failures') is not null then
    alter table public.companion_pairing_failures enable row level security;
    revoke all on public.companion_pairing_failures from public;
    revoke all on public.companion_pairing_failures from anon;
    revoke all on public.companion_pairing_failures from authenticated;
    revoke all on public.companion_pairing_failures from service_role;
    grant select, insert, delete on public.companion_pairing_failures to service_role;
    comment on table public.companion_pairing_failures is 'CR-016 (WS-SEC): deny-by-default for every signed-in user; server only. A time per wrong pairing code and nothing else.';
  end if;
  if to_regclass('public.linkedin_settings') is not null then
    alter table public.linkedin_settings enable row level security;
    revoke all on public.linkedin_settings from public;
    revoke all on public.linkedin_settings from anon;
    revoke all on public.linkedin_settings from authenticated;
    revoke all on public.linkedin_settings from service_role;
    grant select, insert, update on public.linkedin_settings to service_role;
    comment on table public.linkedin_settings is 'CR-016 (WS-SEC): deny-by-default for every signed-in user; server only. Guard trigger private.cr016_check_linkedin_settings() refuses a time zone the database does not know; the numbers are table constraints.';
  end if;
  if to_regclass('public.linkedin_tasks') is not null then
    alter table public.linkedin_tasks enable row level security;
    revoke all on public.linkedin_tasks from public;
    revoke all on public.linkedin_tasks from anon;
    revoke all on public.linkedin_tasks from authenticated;
    revoke all on public.linkedin_tasks from service_role;
    grant select, insert, update on public.linkedin_tasks to service_role;
    comment on table public.linkedin_tasks is 'CR-016 (WS-SEC): deny-by-default for every signed-in user; server only. No contact name, link or message text. Guard trigger private.cr016_check_linkedin_tasks() keeps the organization, the draft, the contact state and the state machine consistent; a finished task is immutable.';
  end if;
end
$$;

-- ---------- 2. Guard: outreach_contacts ----------
create or replace function private.cr016_check_outreach_contacts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_field text;
  v_move text;
  -- CONNECTION_STATES in lib/contracts/linkedin.ts.
  v_states constant text[] := array['NOT_CONNECTED', 'REQUEST_QUEUED', 'REQUEST_PENDING', 'CONNECTED', 'NOT_ACCEPTED', 'UNKNOWN'];
  -- The union of CONNECTION_SERVER_EDGES and the person's moves (PERSON_CONNECTION_TARGETS, never from REQUEST_QUEUED): one 'FROM>TO' per edge.
  v_moves constant text[] := array[
    'NOT_CONNECTED>REQUEST_QUEUED',
    'NOT_CONNECTED>CONNECTED',
    'REQUEST_QUEUED>NOT_CONNECTED',
    'REQUEST_QUEUED>REQUEST_PENDING',
    'REQUEST_QUEUED>CONNECTED',
    'REQUEST_PENDING>NOT_CONNECTED',
    'REQUEST_PENDING>CONNECTED',
    'REQUEST_PENDING>NOT_ACCEPTED',
    'REQUEST_PENDING>UNKNOWN',
    'CONNECTED>NOT_CONNECTED',
    'NOT_ACCEPTED>NOT_CONNECTED',
    'NOT_ACCEPTED>REQUEST_QUEUED',
    'NOT_ACCEPTED>CONNECTED',
    'UNKNOWN>NOT_CONNECTED',
    'UNKNOWN>REQUEST_PENDING',
    'UNKNOWN>CONNECTED'
  ];
  -- LINKEDIN_CONTACTS_PER_COMPANY_MAX in lib/contracts/linkedin.ts.
  v_max constant integer := 10;
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'company_id', 'created_at'];
begin
  if v_row ->> 'connection_state' is null or not ((v_row ->> 'connection_state') = any (v_states)) then
    raise exception 'a contact has a connection state of the list' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    -- the company belongs to the row's organization; its row is locked, so two inserts at the same moment are counted one after the other
    perform 1 from public.companies c
      where c.id::text = v_row ->> 'company_id' and c.org_id::text = v_row ->> 'org_id'
      for update;
    if not found then
      raise exception 'a contact must belong to a company of its own organization' using errcode = '23514';
    end if;
    if (select count(*) from public.outreach_contacts x where x.company_id::text = v_row ->> 'company_id') >= v_max then
      raise exception 'a company can have at most % contacts', v_max using errcode = '23514';
    end if;
    -- a contact starts unconnected, with no request and no connection change
    if v_row ->> 'connection_state' <> 'NOT_CONNECTED' or v_row ->> 'last_request_at' is not null or v_row ->> 'connection_changed_at' is not null then
      raise exception 'a contact starts as not connected, with no request' using errcode = '23514';
    end if;
  else
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'contact field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    -- who added it never changes; it only becomes null when that person's account is deleted
    if v_row -> 'added_by' is distinct from v_old -> 'added_by' and v_row ->> 'added_by' is not null then
      raise exception 'contact field added_by cannot be changed' using errcode = '23514';
    end if;
    -- the connection state moves along the list only, and a move records when it happened (never earlier than the last change; the same instant is allowed, because the server makes the two moves of
    -- UNKNOWN to NOT_CONNECTED to REQUEST_QUEUED, and the rollback of a request that got no task, with one and the same `at`)
    if v_row ->> 'connection_state' is distinct from v_old ->> 'connection_state' then
      v_move := (v_old ->> 'connection_state') || '>' || (v_row ->> 'connection_state');
      if not (v_move = any (v_moves)) then
        raise exception 'a connection cannot move from % to %', v_old ->> 'connection_state', v_row ->> 'connection_state' using errcode = '23514';
      end if;
      if v_row ->> 'connection_changed_at' is null
        or (v_old ->> 'connection_changed_at' is not null and (v_row ->> 'connection_changed_at')::timestamptz < (v_old ->> 'connection_changed_at')::timestamptz) then
        raise exception 'a change of the connection state records when it changed, and not earlier than before' using errcode = '23514';
      end if;
    end if;
    -- the date of the last request never goes backwards or away, except with another profile link (another person)
    if v_row -> 'last_request_at' is distinct from v_old -> 'last_request_at' and v_row ->> 'profile_url' is not distinct from v_old ->> 'profile_url' then
      if v_row ->> 'last_request_at' is null
        or (v_old ->> 'last_request_at' is not null and (v_row ->> 'last_request_at')::timestamptz < (v_old ->> 'last_request_at')::timestamptz) then
        raise exception 'the date of the last request only moves forward' using errcode = '23514';
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- ---------- 3. Guard: companion_devices ----------
create or replace function private.cr016_check_companion_devices()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_field text;
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'label', 'token_hash', 'created_at'];
begin
  if tg_op = 'INSERT' then
    if v_row ->> 'revoked_at' is not null then
      raise exception 'a device starts as not revoked' using errcode = '23514';
    end if;
  else
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'device field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    -- who paired it never changes; it only becomes null when that person's account is deleted
    if v_row -> 'paired_by' is distinct from v_old -> 'paired_by' and v_row ->> 'paired_by' is not null then
      raise exception 'device field paired_by cannot be changed' using errcode = '23514';
    end if;
    -- a revoked device stays revoked, with the time it was revoked
    if v_old ->> 'revoked_at' is not null and v_row -> 'revoked_at' is distinct from v_old -> 'revoked_at' then
      raise exception 'a revoked device stays revoked' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

-- ---------- 4. Guard: companion_pairings ----------
create or replace function private.cr016_check_companion_pairings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_field text;
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'code_hash', 'created_at', 'expires_at'];
begin
  if tg_op = 'INSERT' then
    if v_row ->> 'used_at' is not null then
      raise exception 'a pairing code starts as unused' using errcode = '23514';
    end if;
  else
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'pairing field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    -- who created it never changes; it only becomes null when that person's account is deleted
    if v_row -> 'created_by' is distinct from v_old -> 'created_by' and v_row ->> 'created_by' is not null then
      raise exception 'pairing field created_by cannot be changed' using errcode = '23514';
    end if;
    -- a code is used once
    if v_old ->> 'used_at' is not null and v_row -> 'used_at' is distinct from v_old -> 'used_at' then
      raise exception 'a used pairing code stays used' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

-- ---------- 5. Guard: linkedin_settings ----------
create or replace function private.cr016_check_linkedin_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
begin
  if tg_op = 'UPDATE' and v_row -> 'org_id' is distinct from v_old -> 'org_id' then
    raise exception 'settings field org_id cannot be changed' using errcode = '23514';
  end if;
  -- a time zone the database knows (the contract's schema checks the name with Intl; the database is the second line), when it is new or changed
  if tg_op = 'INSERT' or v_row -> 'timezone' is distinct from v_old -> 'timezone' then
    if not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v_row ->> 'timezone') then
      raise exception 'the time zone is not one the database knows' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

-- ---------- 6. Guard: linkedin_tasks ----------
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
    -- the contact belongs to the task's organization and company (and the company to the organization, by the contact's own guard)
    select to_jsonb(c) into v_contact from public.outreach_contacts c where c.id::text = v_row ->> 'contact_id';
    if v_contact is null
      or v_contact ->> 'org_id' is distinct from v_row ->> 'org_id'
      or v_contact ->> 'company_id' is distinct from v_row ->> 'company_id' then
      raise exception 'a task must belong to a contact of its own organization and company' using errcode = '23514';
    end if;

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

revoke all on function private.cr016_check_outreach_contacts() from public, anon, authenticated;
revoke all on function private.cr016_check_companion_devices() from public, anon, authenticated;
revoke all on function private.cr016_check_companion_pairings() from public, anon, authenticated;
revoke all on function private.cr016_check_linkedin_settings() from public, anon, authenticated;
revoke all on function private.cr016_check_linkedin_tasks() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.outreach_contacts') is not null then
    drop trigger if exists outreach_contacts_guard on public.outreach_contacts;
    create trigger outreach_contacts_guard
      before insert or update on public.outreach_contacts
      for each row execute function private.cr016_check_outreach_contacts();
  end if;
  if to_regclass('public.companion_devices') is not null then
    drop trigger if exists companion_devices_guard on public.companion_devices;
    create trigger companion_devices_guard
      before insert or update on public.companion_devices
      for each row execute function private.cr016_check_companion_devices();
  end if;
  if to_regclass('public.companion_pairings') is not null then
    drop trigger if exists companion_pairings_guard on public.companion_pairings;
    create trigger companion_pairings_guard
      before insert or update on public.companion_pairings
      for each row execute function private.cr016_check_companion_pairings();
  end if;
  if to_regclass('public.linkedin_settings') is not null then
    drop trigger if exists linkedin_settings_guard on public.linkedin_settings;
    create trigger linkedin_settings_guard
      before insert or update on public.linkedin_settings
      for each row execute function private.cr016_check_linkedin_settings();
  end if;
  if to_regclass('public.linkedin_tasks') is not null then
    drop trigger if exists linkedin_tasks_guard on public.linkedin_tasks;
    create trigger linkedin_tasks_guard
      before insert or update on public.linkedin_tasks
      for each row execute function private.cr016_check_linkedin_tasks();
  end if;
end
$$;

-- ---------- 7. The outreach guard, replaced ----------
-- The function private.cr015_check_outreach_messages() was last defined in 20261215090000_sec_cr015_campaigns_guard.sql. A migration that was applied is never edited, so this file replaces it
-- (create or replace, same name, same signature, same trigger function, so the trigger keeps working and is re-created below) with the SAME body plus ONE rule, between the two CR-016 marker
-- comments: `source` never changes, and a row whose source is 'companion' needs a CLAIMED MESSAGE task for the same draft in the same organization (the companion records a message only while it
-- holds the task that sent it). Every other line, constant, check and error is the phase C text word for word (tests/security/sql-policies-cr016.test.ts compares them). Same security properties:
-- SECURITY DEFINER, empty search_path, not callable by API roles, every refusal a check violation (23514).
create or replace function private.cr015_check_outreach_messages()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_draft jsonb;
  v_field text;
  v_outcome text := v_row ->> 'outcome';
  -- OUTREACH_CHANNELS and OUTREACH_OUTCOMES in lib/contracts/outreach.ts.
  v_channels constant text[] := array['email', 'linkedin'];
  v_outcomes constant text[] := array['REPLIED', 'MEETING', 'NO_REPLY', 'BOUNCED'];
  -- OUTREACH_CLEARING_OUTCOMES in lib/contracts/outreach.ts: these outcomes clear the follow-up date.
  v_clearing constant text[] := array['REPLIED', 'MEETING', 'BOUNCED'];
  -- The only draft state a message can be marked as sent from (decision 1).
  v_sendable constant text := 'EXPORTED';
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'company_id', 'draft_id', 'channel', 'sent_on', 'created_at'];
begin
  if v_row ->> 'channel' is null or not ((v_row ->> 'channel') = any (v_channels)) then
    raise exception 'an outreach message needs the channel email or linkedin' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    -- the company belongs to the row's organization
    if not exists (
      select 1 from public.companies c
      where c.id::text = v_row ->> 'company_id' and c.org_id::text = v_row ->> 'org_id'
    ) then
      raise exception 'an outreach message must belong to a company of its own organization' using errcode = '23514';
    end if;
    -- the draft exists, belongs to the same organization and the same company, and has left the product
    select to_jsonb(d) into v_draft from public.drafts d where d.id::text = v_row ->> 'draft_id';
    if v_draft is null then
      raise exception 'an outreach message must belong to an existing draft' using errcode = '23514';
    end if;
    if v_draft ->> 'org_id' is distinct from v_row ->> 'org_id' then
      raise exception 'an outreach message must belong to a draft of its own organization' using errcode = '23514';
    end if;
    if v_draft ->> 'company_id' is distinct from v_row ->> 'company_id' then
      raise exception 'an outreach message must belong to the company of its draft' using errcode = '23514';
    end if;
    if v_draft ->> 'state' is distinct from v_sendable then
      raise exception 'only a draft that was copied or exported can be marked as sent' using errcode = '23514';
    end if;
  else
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'outreach message field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    -- who marked it never changes; it only becomes null when that person's account is deleted
    if v_row -> 'sent_by' is distinct from v_old -> 'sent_by' and v_row ->> 'sent_by' is not null then
      raise exception 'outreach message field sent_by cannot be changed' using errcode = '23514';
    end if;
  end if;

  -- >>> CR-015 phase C: the campaign rule (the only change to this function)
  if v_row ->> 'campaign_id' is not null then
    if tg_op = 'INSERT' and not exists (
      select 1 from public.campaigns k
      where k.id::text = v_row ->> 'campaign_id' and k.org_id::text = v_row ->> 'org_id'
    ) then
      raise exception 'an outreach message must belong to a campaign of its own organization' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and v_row -> 'campaign_id' is distinct from v_old -> 'campaign_id' then
      raise exception 'outreach message field campaign_id cannot be changed' using errcode = '23514';
    end if;
  end if;
  -- <<< CR-015 phase C: the campaign rule

  -- >>> CR-016 phase E1: the source rule (the only change to this function)
  if tg_op = 'UPDATE' and v_row -> 'source' is distinct from v_old -> 'source' then
    raise exception 'outreach message field source cannot be changed' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' and v_row ->> 'source' = 'companion' then
    -- a rehearsal claim (rehearsed_at is set) sent nothing, so it never allows a companion record
    if not exists (
      select 1 from public.linkedin_tasks k
      where k.draft_id::text = v_row ->> 'draft_id' and k.org_id::text = v_row ->> 'org_id' and k.kind = 'MESSAGE' and k.state = 'CLAIMED' and k.rehearsed_at is null
    ) then
      raise exception 'a message recorded by the companion needs a claimed message task of its own organization' using errcode = '23514';
    end if;
  end if;
  -- <<< CR-016 phase E1: the source rule

  -- the outcome: one of the four, or none; its time and its person are set and cleared together with it
  if v_outcome is not null and not (v_outcome = any (v_outcomes)) then
    raise exception 'an outreach outcome is REPLIED, MEETING, NO_REPLY, BOUNCED or none' using errcode = '23514';
  end if;
  if v_outcome is null then
    if v_row ->> 'outcome_at' is not null or v_row ->> 'outcome_by' is not null then
      raise exception 'outcome_at and outcome_by are cleared together with the outcome' using errcode = '23514';
    end if;
  elsif tg_op = 'INSERT' or v_old ->> 'outcome' is distinct from v_outcome then
    if v_row ->> 'outcome_at' is null or v_row ->> 'outcome_by' is null then
      raise exception 'an outcome is set together with outcome_at and outcome_by' using errcode = '23514';
    end if;
  end if;

  -- a reply, a meeting or a bounce ends the reminders (decision 5)
  if v_outcome is not null and v_outcome = any (v_clearing) and v_row ->> 'follow_up_on' is not null then
    raise exception 'a reply, a meeting or a bounce clears the follow-up date' using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.cr015_check_outreach_messages() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.outreach_messages') is not null then
    drop trigger if exists outreach_messages_guard on public.outreach_messages;
    create trigger outreach_messages_guard
      before insert or update on public.outreach_messages
      for each row execute function private.cr015_check_outreach_messages();
  end if;
end
$$;

-- ---------- 8. The two RPCs of the tables file: execute for the service role only ----------
-- Stated again so this file stands alone: they are called by the server with the service role, never by a signed-in user.
do $$
begin
  if to_regprocedure('public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer)') is not null then
    revoke all on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) from public, anon, authenticated;
    grant execute on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) to service_role;
  end if;
  if to_regprocedure('public.companion_pair_device(text, text, text, timestamptz)') is not null then
    revoke all on function public.companion_pair_device(text, text, text, timestamptz) from public, anon, authenticated;
    grant execute on function public.companion_pair_device(text, text, text, timestamptz) to service_role;
  end if;
end
$$;
