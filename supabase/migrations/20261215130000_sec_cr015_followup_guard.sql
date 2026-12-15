-- CR-015 phase D (WS-SEC block, written by WS-BE for review): the follow-up draft and the drafts guard (project-docs/cr015-kickoff.md decisions 11 to 13 and "Phase D design" D1, D2, D4, D7 and D8;
-- lib/contracts/followup.ts; milestone-05b-outreach). A NEW version of the M5 drafts guard `private.m5_check_drafts()` that differs from the applied one by exactly ONE marked block.
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after the WS-BE file 20261215110000_be_cr015_followup_drafts.sql (the `sequence` and
-- `parent_draft_id` columns, which this file reads through to_jsonb(new) / to_jsonb(old), so it also compiles before they exist: an absent column is null, which is a first message) and after
-- phase C's 20261215090000_sec_cr015_campaigns_guard.sql. The M5 file 20261210030000_sec_m5_drafts_guard.sql that defines the function is NEVER edited: its trigger `drafts_m5_guard` stays attached
-- and now runs this function, because `create or replace function` changes the body and keeps the name.
--
-- Principle (unchanged from M5, ERR-CO-025): THE SERVER READS AND WRITES `drafts`, A SIGNED-IN USER DOES NEITHER. Grants, row level security and the trigger are as M5 left them; this file only
-- replaces the function body. Everything M5's guard refused is still refused, word for word.
--
-- What the ONE new block refuses (marked `>>> CR-015 phase D` ... `<<< CR-015 phase D`):
--   UPDATE  a change of `sequence` or `parent_draft_id` (ever): a draft never moves to the other chain and never follows another first message.
--   INSERT  a sequence other than 1 or 2 (there is no third message), and a first message that names a parent. A follow-up (sequence 2) is refused when
--             - it names no parent, or the parent draft does not exist;
--             - the parent belongs to ANOTHER organization or ANOTHER company than the follow-up's own;
--             - the parent is not itself a first message (a follow-up has no follow-up);
--             - the parent is not in state EXPORTED (the first message must have left the product);
--             - the parent has no outreach_messages row (it was never marked as sent), or that row's outcome is REPLIED, MEETING or BOUNCED (the second line of the rule that NO_REPLY or "no outcome
--               yet" are the only outcomes a follow-up exists for; the service refuses first with a plain sentence).
--           Each refusal has its own plain message and the error code 23514 (check_violation). The rules apply to a NEW row, which also covers the new version an edit saves (`edit_draft_version`
--           inserts it): editing a follow-up whose first message now has a reply is refused here too. A state move of an existing follow-up (reject, void, ...) is never refused for that reason.
-- NOT checked here (code only, lib/server/followup-service.ts, lib/server/draft-service.ts): the role of the caller (Researcher or Admin writes, Reviewer or Admin approves); that the company is
-- not on hold, suppressed, an existing client or a duplicate; that only ONE follow-up exists per first message (the unique key (company_id, sequence, version) and the service's newest-version rule);
-- that the follow-up cites only facts of its first message's evidence snapshot and passes V1 to V7 (wording is the validator's, lib/domain/draft-validator.ts); that a follow-up whose first message gets a
-- reply LATER cannot be approved, copied or exported (the service refuses with a plain sentence; this guard does not look at the outcome on an update).
-- ASSUMPTIONS (coordinator, please check): public.drafts has id, org_id, company_id, state and, from 20261215110000, sequence and parent_draft_id; public.outreach_messages has org_id, draft_id (unique)
-- and outcome as in 20261215010000_be_cr015_outreach_messages.sql; `private.m5_check_drafts()` is attached by the trigger `drafts_m5_guard` (restated below so this file stands alone). The new block
-- reads `public.outreach_messages` only when a follow-up is inserted, so a first message never depends on that table.
-- SECURITY DEFINER with a fixed empty search_path (scan rule S9). Idempotent: create or replace, grants can be re-run, drop trigger if exists.

-- ---------- 1. Guard function: the M5 function plus one block ----------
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
