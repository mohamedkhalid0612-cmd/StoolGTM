-- WS-SEC M5 (1/1): drafts. Deny-by-default grants and the guard trigger (m5-kickoff.md decisions 8 to 13 and 18a, AC67, AC68, AC29 security half, AC27, AC28, AC25).
-- NOT APPLIED by WS-SEC: the coordinator applies it after the owner's yes (dry run first). It sorts after the WS-BE migration 2026121001xxxx that adds the
-- M5 columns, and it reads every column through to_jsonb(new) / to_jsonb(old), so it also runs before those columns exist (an absent column is null).
--
-- Principle: THE SERVER READS AND WRITES, A SIGNED-IN USER DOES NEITHER (ERR-CO-025, coordinator ruling 18a in m5-kickoff.md). A draft is the text a Reviewer
-- approves and a person later sends from their own mailbox, and its row names who asked for it and who approved it. Every read and every write therefore goes
-- through the server routes (roles applied, no user id returned) with the organization id taken from the verified session. The table stays deny-by-default for
-- `anon` and `authenticated`: row level security is on (M0), there is NO policy of any kind, and no table privilege is granted to either role. The service
-- role bypasses RLS and application code can have a bug, so the guard trigger below refuses what must never be stored, whoever writes (defence in depth).
--
-- What the guard refuses (each rule has a test in tests/security/sql-policies-m5.test.ts):
--   (c) the state SENT, always: nothing is sent by the product (F1 stays off, PRD P1);
--   (a) a state move that DRAFT_TRANSITIONS in lib/contracts/draft.ts does not allow (v_moves below is that table, one 'FROM>TO' per edge; a test compares
--       the two in both directions); a new row may only START in a production state (v_start), never straight into a decision or an end state;
--   (b) a change of subject, segments or evidence once a draft is APPROVED, EXPORTED or REJECTED, in the same statement that moves it there, and also once it
--       is REVOKED, VOIDED or NEEDS_RESOLUTION (v_frozen_after, v_frozen_into): "the approved text is exactly what was checked"; an edit is a NEW row (decision 8);
--   an APPROVED or EXPORTED draft always records who approved it and when (FR-LOG-3); entering APPROVED needs an ACTIVE reviewer or admin of the draft's own
--       organization as approver (P7, AC27) and, for a company in Germany, the recorded consent confirmation (F5, AC28);
--   a REJECTED draft carries a reason of at least 3 characters (RejectDraftInput); a DRAFT_READY draft carries a validator result that says passed (an invalid
--       draft is never ready, FR-DRF-4, AC25);
--   a new draft belongs to a company of its OWN organization, and its requester (when recorded) is an active member of it;
--   id, org_id, company_id, version and created_at never change, and requested_by never changes once it is set (the self-approval log depends on it).
-- NOT checked here (code only): wording of the draft (validator V1 to V6, lib/domain/draft-validator.ts), that the cited facts exist, that the validator result
-- belongs to the text it sits next to (a draft is re-checked on every edit by creating a new row), the 12 month retention delete (the service role keeps DELETE
-- for that job; a delete is not guarded here), the Germany country test beyond companies.country = 'DE'.
-- ASSUMPTIONS (coordinator, please check against the WS-BE migration): table public.drafts as in 20261123000100_be_m0_schema_draft.sql plus the kickoff columns
-- requested_by, evidence, consent_confirmed_at (approved_by, approved_at, consent_confirmed_by, rejection_reason, validator_result already exist); the approval,
-- the consent record and the validator result are written in the SAME statement that sets the new state; validator_result holds the DraftValidation JSON
-- {passed, failures}. If BE stores one of them differently, change that one rule here (they are separate checks) and its test.
-- SECURITY DEFINER with a fixed search_path (scan rule S9). Idempotent: grants can be re-run, create or replace, drop trigger if exists.

-- ---------- 1. Grants: no signed-in read, no signed-in write; the server does both ----------
do $$
begin
  if to_regclass('public.drafts') is not null then
    alter table public.drafts enable row level security;   -- already on since M0; stated again so this file stands alone
    revoke all on public.drafts from anon;
    revoke all on public.drafts from authenticated;
    revoke all on public.drafts from service_role;
    grant select, insert, update, delete on public.drafts to service_role;
    comment on table public.drafts is 'M5 (WS-SEC): deny-by-default for every signed-in user (RLS on, no policy, no table privilege for the API roles); every read and write is server-side (service role, organization id from the verified session). Guard trigger private.m5_check_drafts() keeps the state machine, the approved text, the approval record, the consent record and the SENT ban.';
  end if;
end
$$;

-- ---------- 2. Guard trigger ----------
create or replace function private.m5_check_drafts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_new_state text := v_row ->> 'state';
  v_old_state text := case when tg_op = 'UPDATE' then v_old ->> 'state' else null end;
  v_field text;
  -- One 'FROM>TO' per edge of DRAFT_TRANSITIONS (lib/contracts/draft.ts). SENT appears nowhere.
  v_moves constant text[] := array[
    'GENERATING>VALIDATING', 'GENERATING>VOIDED',
    'VALIDATING>DRAFT_READY', 'VALIDATING>REGENERATING', 'VALIDATING>NEEDS_RESOLUTION', 'VALIDATING>VOIDED',
    'REGENERATING>GENERATING', 'REGENERATING>VOIDED',
    'DRAFT_READY>APPROVED', 'DRAFT_READY>REJECTED', 'DRAFT_READY>EDITED', 'DRAFT_READY>VOIDED',
    'EDITED>VALIDATING', 'EDITED>VOIDED',
    'APPROVED>EXPORTED', 'APPROVED>REVOKED', 'APPROVED>VOIDED',
    'REVOKED>DRAFT_READY', 'REVOKED>VOIDED',
    'NEEDS_RESOLUTION>VOIDED'
  ];
  -- The states a new row may start in: the production states. A decision or an end state is only ever reached by a move.
  v_start constant text[] := array['GENERATING', 'VALIDATING', 'REGENERATING', 'EDITED', 'DRAFT_READY', 'NEEDS_RESOLUTION'];
  -- The text (subject, segments, evidence) is fixed once the draft has left production.
  v_frozen_after constant text[] := array['APPROVED', 'EXPORTED', 'REJECTED', 'REVOKED', 'VOIDED', 'NEEDS_RESOLUTION', 'SENT'];
  v_frozen_into constant text[] := array['APPROVED', 'EXPORTED', 'REJECTED'];
begin
  if v_new_state is null then
    raise exception 'a draft needs a state' using errcode = '23514';
  end if;

  -- (c) nothing is sent by the product
  if v_new_state = 'SENT' then
    raise exception 'the state SENT is not reachable: the product sends nothing' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    if not (v_new_state = any (v_start)) then
      raise exception 'a new draft cannot start in state %', v_new_state using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.companies c
      where c.id::text = v_row ->> 'company_id' and c.org_id::text = v_row ->> 'org_id'
    ) then
      raise exception 'a draft must belong to a company of its own organization' using errcode = '23514';
    end if;
    if v_row ->> 'requested_by' is not null and not exists (
      select 1 from public.memberships m
      where m.org_id::text = v_row ->> 'org_id' and m.user_id::text = v_row ->> 'requested_by' and m.status = 'active'
    ) then
      raise exception 'the person who requested a draft must be an active member of its organization' using errcode = '23514';
    end if;
  else
    foreach v_field in array array['id', 'org_id', 'company_id', 'version', 'created_at'] loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'draft field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    if v_old ->> 'requested_by' is not null and v_row -> 'requested_by' is distinct from v_old -> 'requested_by' then
      raise exception 'draft field requested_by cannot be changed' using errcode = '23514';
    end if;

    -- (a) the state machine
    if v_new_state is distinct from v_old_state and not ((v_old_state || '>' || v_new_state) = any (v_moves)) then
      raise exception 'illegal draft state move from % to %', v_old_state, v_new_state using errcode = '23514';
    end if;

    -- (b) the approved text is exactly what was checked
    if v_old_state = any (v_frozen_after) or v_new_state = any (v_frozen_into) then
      foreach v_field in array array['subject', 'segments', 'evidence'] loop
        if v_row -> v_field is distinct from v_old -> v_field then
          raise exception 'the % of a draft cannot change in state % (an edit makes a new version)', v_field, v_old_state using errcode = '23514';
        end if;
      end loop;
    end if;
  end if;

  -- an invalid draft is never ready
  if v_new_state = 'DRAFT_READY' and v_row -> 'validator_result' -> 'passed' is distinct from 'true'::jsonb then
    raise exception 'a draft is ready only when its validator result says passed' using errcode = '23514';
  end if;

  if v_new_state = 'REJECTED' and length(btrim(coalesce(v_row ->> 'rejection_reason', ''))) < 3 then
    raise exception 'a rejection needs a reason of at least 3 characters' using errcode = '23514';
  end if;

  -- the approval record (FR-LOG-3) and who may approve (P7, AC27), and the consent record for Germany (F5, AC28)
  if v_new_state in ('APPROVED', 'EXPORTED') and (v_row ->> 'approved_by' is null or v_row ->> 'approved_at' is null) then
    raise exception 'an approved draft records who approved it and when' using errcode = '23514';
  end if;
  if v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED' then
    if not exists (
      select 1 from public.memberships m
      where m.org_id::text = v_row ->> 'org_id' and m.user_id::text = v_row ->> 'approved_by'
        and m.status = 'active' and m.roles && array['reviewer', 'admin']
    ) then
      raise exception 'only an active reviewer or admin of the organization can approve a draft' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.companies c
      where c.id::text = v_row ->> 'company_id' and upper(btrim(c.country::text)) = 'DE'
    ) and (v_row ->> 'consent_confirmed_by' is null or v_row ->> 'consent_confirmed_at' is null) then
      raise exception 'a draft for a company in Germany needs the recorded consent confirmation before it is approved' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.m5_check_drafts() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.drafts') is not null then
    drop trigger if exists drafts_m5_guard on public.drafts;
    create trigger drafts_m5_guard
      before insert or update on public.drafts
      for each row execute function private.m5_check_drafts();
  end if;
end
$$;
