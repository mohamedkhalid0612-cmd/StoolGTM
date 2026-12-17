-- CR-018 phase F1 (WS-SEC block, written by WS-BE for review): the Autopilot's approval and the drafts guard (project-docs/cr018-kickoff.md; lib/contracts/autopilot.ts). A NEW version of the M5 drafts guard
-- `private.m5_check_drafts()` that differs from the applied one (20261215130000_sec_cr015_followup_guard.sql, the latest) by exactly ONE marked block, plus one column on `drafts`.
-- NOT APPLIED: the coordinator applies it only after a dry run and the owner's separate yes. It sorts after 20261216030000_be_cr018_autopilot.sql (the table `autopilot_settings`, which the new block reads)
-- and after every earlier file that touches `drafts`. The files that define the function earlier (20261210030000, 20261215130000) are NEVER edited: the trigger `drafts_m5_guard` stays attached
-- and now runs this function, because `create or replace function` changes the body and keeps the name.
--
-- Principle (unchanged from M5, ERR-CO-025): THE SERVER READS AND WRITES `drafts`, A SIGNED-IN USER DOES NEITHER. Grants, row level security and the trigger are as M5 left them; this file adds one column and
-- replaces the function body. Everything the guard refused before is still refused, word for word (the person's approval rules are untouched: the approver and the time, the reviewer or admin
-- membership, the consent record for Germany).
--
-- The column: `drafts.approved_via`, null (a draft that was never approved, and a person's approval as the server writes it today) or 'person' or 'autopilot'. A table constraint says an approval by
-- the autopilot has NO approver (`approved_by` null): the system is not a person.
--
-- What the ONE new block refuses (marked `>>> CR-018` ... `<<< CR-018`):
--   BOTH    a value of `approved_via` other than 'person' or 'autopilot'; a draft that is not approved (any more) and still has a kind of approval.
--   INSERT  a new draft that already has a kind of approval.
--   UPDATE  a change of `approved_via` except (a) set together with the move into APPROVED, or (b) cleared when a REVOKED draft goes back to DRAFT_READY (the revoke).
--   an approval by the autopilot (`approved_via` = 'autopilot'):
--             - with an approver, or without the time, or with a consent confirmation (the autopilot confirms no consent); a later change of the approver;
--             - when it ENTERS APPROVED (not on a later move such as the delivery APPROVED to EXPORTED, a revoke or a void, so a pause or a switch-off in between never blocks the delivery of a draft that was
--               already approved): a validator result that is not passed; a draft a person requested or edited (`requested_by` is not null: the system releases only what it wrote itself); an organization with no `autopilot_settings` row, or one that is not enabled or is paused; a company in Germany (the
--               consent rule is NOT exempted: the autopilot does not approve for Germany at all); a company that is SUPPRESSED, BLOCKED_EXISTING_CLIENT, DUPLICATE or ON_HOLD.
--           The person's rules further down do not apply to an approval by the autopilot (the block ends with `return new`); they apply to every other row exactly as before.
-- NOT checked here (code only, lib/domain/draft-gate.ts, lib/server/draft-autopilot.ts): the reader-score band and its freshness, the contact, the limits, the LinkedIn companion's state, the rewrite count. The
-- database is the second line for the rules that must never be broken whoever writes: switch, pause, Germany, blocked companies, a passed check, and "no approver means the autopilot".
-- Each refusal has its own plain message and the error code 23514 (check_violation). No message names a row value.
-- ASSUMPTIONS (coordinator, please check): public.drafts has id, org_id, company_id, state, validator_result, approved_by, approved_at, consent_confirmed_by and consent_confirmed_at; public.companies has id,
-- org_id, country and status (text); public.autopilot_settings has org_id, enabled and paused as in 20261216030000. The new block reads `autopilot_settings` only when a draft with approved_via 'autopilot'
-- is written, so every other draft never depends on that table. The linkedin_tasks guard asks nothing about who approved (it checks APPROVED and the version), and `queued_by` is nullable and unguarded, so a
-- task for an approved draft can be queued by the system. SECURITY DEFINER with a fixed empty search_path (scan rule S9). Idempotent: add column if not exists, create or replace, drop trigger if exists.

-- ---------- 0. The column ----------
do $$
begin
  if to_regclass('public.drafts') is not null then
    alter table public.drafts add column if not exists approved_via text null;
    alter table public.drafts drop constraint if exists drafts_approved_via_chk;
    alter table public.drafts add constraint drafts_approved_via_chk check (approved_via is null or approved_via in ('person', 'autopilot'));
    alter table public.drafts drop constraint if exists drafts_approved_via_no_approver_chk;
    alter table public.drafts add constraint drafts_approved_via_no_approver_chk check (approved_via is distinct from 'autopilot' or approved_by is null);
    comment on column public.drafts.approved_via is 'CR-018 (WS-BE): who approved this version: null (never approved, or a person as the server writes it today), person, or autopilot (the system approved it, with no approver). Set only with the move into APPROVED, cleared by a revoke. Only lib/server/draft-autopilot.ts writes autopilot.';
  end if;
end
$$;

-- ---------- 1. Guard function: the CR-015 function plus one block ----------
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

  -- >>> CR-015 phase D: the follow-up rules (the only change to this function)
  declare
    v_seq text := coalesce(v_row ->> 'sequence', '1');
    v_parent jsonb;
    v_outcome text;
  begin
    if tg_op = 'UPDATE' then
      -- which chain a draft belongs to, and which first message a follow-up follows, never change
      foreach v_field in array array['sequence', 'parent_draft_id'] loop
        if v_row -> v_field is distinct from v_old -> v_field then
          raise exception 'draft field % cannot be changed', v_field using errcode = '23514';
        end if;
      end loop;
    else
      if v_seq not in ('1', '2') then
        raise exception 'there is no draft sequence %: a draft is a first message or a follow-up', v_seq using errcode = '23514';
      end if;
      if v_seq = '1' and v_row ->> 'parent_draft_id' is not null then
        raise exception 'a first message draft has no parent' using errcode = '23514';
      end if;
      if v_seq = '2' then
        if v_row ->> 'parent_draft_id' is null then
          raise exception 'a follow-up draft needs the first message it follows' using errcode = '23514';
        end if;
        select to_jsonb(d) into v_parent from public.drafts d where d.id = (v_row ->> 'parent_draft_id')::uuid;
        if v_parent is null then
          raise exception 'the first message of a follow-up draft does not exist' using errcode = '23514';
        end if;
        if v_parent ->> 'org_id' is distinct from v_row ->> 'org_id' then
          raise exception 'the first message of a follow-up draft must belong to the same organization' using errcode = '23514';
        end if;
        if v_parent ->> 'company_id' is distinct from v_row ->> 'company_id' then
          raise exception 'the first message of a follow-up draft must belong to the same company' using errcode = '23514';
        end if;
        if coalesce(v_parent ->> 'sequence', '1') <> '1' then
          raise exception 'a follow-up draft can only follow a first message' using errcode = '23514';
        end if;
        if v_parent ->> 'state' is distinct from 'EXPORTED' then
          raise exception 'a follow-up draft can only follow a first message that was exported' using errcode = '23514';
        end if;
        select o.outcome into v_outcome from public.outreach_messages o
        where o.draft_id = (v_row ->> 'parent_draft_id')::uuid and o.org_id::text = v_row ->> 'org_id';
        if not found then
          raise exception 'a follow-up draft can only follow a first message that was marked as sent' using errcode = '23514';
        end if;
        if v_outcome is not null and v_outcome <> 'NO_REPLY' then
          raise exception 'a follow-up draft is not written when the first message has a reply, a meeting or a bounce' using errcode = '23514';
        end if;
      end if;
    end if;
  end;
  -- <<< CR-015 phase D: the follow-up rules

  -- an invalid draft is never ready
  if v_new_state = 'DRAFT_READY' and v_row -> 'validator_result' -> 'passed' is distinct from 'true'::jsonb then
    raise exception 'a draft is ready only when its validator result says passed' using errcode = '23514';
  end if;

  if v_new_state = 'REJECTED' and length(btrim(coalesce(v_row ->> 'rejection_reason', ''))) < 3 then
    raise exception 'a rejection needs a reason of at least 3 characters' using errcode = '23514';
  end if;

  -- >>> CR-018: the Autopilot's approval (the only change to this function)
  declare
    v_via text := v_row ->> 'approved_via';
    v_old_via text := case when tg_op = 'UPDATE' then v_old ->> 'approved_via' else null end;
  begin
    if v_via is not null and v_via not in ('person', 'autopilot') then
      raise exception 'a draft is approved by a person or by the autopilot' using errcode = '23514';
    end if;
    if tg_op = 'INSERT' then
      if v_via is not null then
        raise exception 'a new draft has no approval' using errcode = '23514';
      end if;
    elsif v_via is distinct from v_old_via then
      -- the kind of approval is set only together with the move into APPROVED, and cleared only when a revoked draft goes back to the queue
      if not (
        (v_old_via is null and v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED')
        or (v_via is null and v_old_state = 'REVOKED' and v_new_state = 'DRAFT_READY')
      ) then
        raise exception 'draft field approved_via cannot be changed except with the approval and the revoke' using errcode = '23514';
      end if;
    end if;
    -- a draft that is not approved (any more) has no kind of approval
    if v_via is not null and v_new_state not in ('APPROVED', 'EXPORTED', 'REVOKED', 'VOIDED') then
      raise exception 'only an approved draft records how it was approved' using errcode = '23514';
    end if;

    if v_via = 'autopilot' then
      -- the system approves with NO approver: a person who approves is a person (the rules below), so "autopilot" never stands in for a reviewer
      if v_row ->> 'approved_by' is not null or v_row ->> 'approved_at' is null
        or v_row ->> 'consent_confirmed_by' is not null or v_row ->> 'consent_confirmed_at' is not null then
        raise exception 'an approval by the autopilot has a time, no approver and no consent confirmation' using errcode = '23514';
      end if;
      if tg_op = 'UPDATE' and v_row ->> 'approved_by' is distinct from v_old ->> 'approved_by' then
        raise exception 'draft field approved_by cannot be changed on an approval by the autopilot' using errcode = '23514';
      end if;
      -- the gate is checked when the draft ENTERS the approved state; a later move (delivery, revoke, void) is not blocked because the autopilot was switched off or paused in between
      if v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED' then
        if v_row -> 'validator_result' -> 'passed' is distinct from 'true'::jsonb then
          raise exception 'the autopilot approves only a draft whose validator result says passed' using errcode = '23514';
        end if;
        -- the system releases only what the system itself asked for: a draft a person requested or edited keeps waiting for a person
        if v_row ->> 'requested_by' is not null then
          raise exception 'the autopilot approves only a draft that no person asked for or edited' using errcode = '23514';
        end if;
        if not exists (
          select 1 from public.autopilot_settings s
          where s.org_id::text = v_row ->> 'org_id' and s.enabled and not s.paused
        ) then
          raise exception 'the autopilot is not switched on for this organization, or it is paused' using errcode = '23514';
        end if;
        -- Germany needs a person's consent confirmation: the autopilot does not approve for a company in Germany
        if exists (
          select 1 from public.companies c
          where c.id::text = v_row ->> 'company_id' and upper(btrim(c.country::text)) = 'DE'
        ) then
          raise exception 'the autopilot does not approve a draft for a company in Germany' using errcode = '23514';
        end if;
        if exists (
          select 1 from public.companies c
          where c.id::text = v_row ->> 'company_id'
            and c.status in ('SUPPRESSED', 'BLOCKED_EXISTING_CLIENT', 'DUPLICATE', 'ON_HOLD')
        ) then
          raise exception 'the autopilot does not approve a draft for a company that is on hold or blocked' using errcode = '23514';
        end if;
      end if;
      -- the person rules below (an approver, a reviewer or admin, the consent record) are for a person's approval
      return new;
    end if;
  end;
  -- <<< CR-018: the Autopilot's approval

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

-- ---------- 2. Trigger (as M5 left it; restated so this file stands alone) ----------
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
