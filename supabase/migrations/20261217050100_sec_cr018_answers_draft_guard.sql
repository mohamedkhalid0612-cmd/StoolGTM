-- CR-018 phase F4 (WS-BE-3, for WS-SEC review): the drafts guard learns the ANSWER to a reply (sequence 3). A NEW version of `private.m5_check_drafts()` that differs from the one before it
-- (20261216040000_sec_cr018_draft_autopilot_guard.sql, the Autopilot's approval) by exactly ONE changed line (a draft may be sequence 3) and ONE marked block (`>>> CR-018 phase F4` ... `<<< CR-018 phase F4`).
-- NOT APPLIED: the coordinator applies it only after a dry run and the owner's separate yes. It sorts after 20261217050000_be_cr018_answers_drafts.sql (the column `drafts.reply_to_id`, which the block reads)
-- and after the replies table 20261217030000_be_cr018_replies.sql (`public.replies`), the contacts columns of 20261217010000_be_cr018_contacts_source.sql (`outreach_contacts.do_not_contact` and
-- `thread_closed_at`) and the settings columns of 20261217023000_be_cr018_autopilot_find_read.sql (`autopilot_settings.answer_replies` and `booking_link`). The files that define the function earlier are NEVER
-- edited: the trigger `drafts_m5_guard` stays attached and now runs this body, because `create or replace function` changes the body and keeps the name.
--
-- Principle (unchanged, ERR-CO-025): THE SERVER READS AND WRITES `drafts`, A SIGNED-IN USER DOES NEITHER. Everything the guard refused before is still refused, word for word.
--
-- What the ONE new block refuses:
--   a draft that is NOT an answer and still names a reply (`reply_to_id`);
--   INSERT of an answer: no reply named; a parent; a person who requested it (the system writes answers); a reply that does not exist, belongs to another organization or company, has a class other
--             than INTERESTED or QUESTION, is not CLASSIFIED or ANSWERED, or has a hand-over reason (a person answers those);
--   UPDATE of an answer: a change of the reply it names, except to null (the foreign key's set-null when the reply is deleted);
--   an answer that ENTERS APPROVED (a person's approval and the autopilot's alike): a reply that is gone; a contact who asked to be left alone (`do_not_contact`).
--   an answer APPROVED BY THE AUTOPILOT, additionally: the Autopilot setting `answer_replies` off or no saved booking link; a reply that is not CLASSIFIED or ANSWERED, not INTERESTED or QUESTION, or with a
--             hand-over reason; a conversation that is closed (`thread_closed_at`); a company with no known country (Germany, a blocked company and a switch that is off or paused are refused by the
--             existing Autopilot block that follows); a conversation that already has 4 approved or exported answers of the contact (AUTOPILOT_REPLY_TURN_LIMIT).
-- The checks use the tables' columns directly (not a JSON read), so a missing column fails the statement (closed) rather than silently passing. A DRAFT_READY answer needs a passed validator result by the
-- existing rule ("a draft is ready only when its validator result says passed"), so a failed answer can never wait for a decision. Each refusal has its own plain message and the error code 23514
-- (check_violation); no message names a row value. Reading the tables needs no grant: the function is SECURITY DEFINER with a fixed empty search_path (scan rule S9) and executable by nobody but the owner.
-- NOT checked here (code only): the answer rules A1 to A10, the gate, the limits, the companion. NOT checked either: that the reply's contact is the contact the message is queued to (the queue checks it,
-- lib/server/linkedin-queue-service.ts).
-- ASSUMPTIONS (coordinator, please check): public.drafts has id, org_id, company_id, state, sequence, parent_draft_id, requested_by, approved_via and reply_to_id; public.replies has id, org_id, company_id,
-- contact_id, state, class and hand_over (text[]); public.outreach_contacts has id, do_not_contact and thread_closed_at; public.autopilot_settings has org_id, answer_replies and booking_link; public.companies
-- has id and country. Idempotent: create or replace, drop trigger if exists.

-- ---------- 1. Guard function: the previous function, one changed line and one marked block ----------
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
      if v_seq not in ('1', '2', '3') then -- CR-018 phase F4: 3 is an answer to a reply (the one changed line of this function)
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

  -- >>> CR-018 phase F4: answers to replies, sequence 3 (the only block this file adds)
  declare
    v_a_seq text := coalesce(v_row ->> 'sequence', '1');
    v_a_reply jsonb;
    v_a_turns integer;
  begin
    if v_a_seq <> '3' then
      -- only an answer to a reply names a reply
      if v_row ->> 'reply_to_id' is not null then
        raise exception 'only an answer to a reply (sequence 3) names a reply' using errcode = '23514';
      end if;
    elsif tg_op = 'INSERT' then
      -- an answer is written by the system for ONE reply of its own organization and company, a reply the system may still answer
      if v_row ->> 'reply_to_id' is null then
        raise exception 'an answer draft needs the reply it answers' using errcode = '23514';
      end if;
      if v_row ->> 'parent_draft_id' is not null then
        raise exception 'an answer draft has no parent' using errcode = '23514';
      end if;
      if v_row ->> 'requested_by' is not null then
        raise exception 'an answer draft is written by the system: no person asked for it' using errcode = '23514';
      end if;
      select to_jsonb(r) into v_a_reply from public.replies r where r.id::text = v_row ->> 'reply_to_id';
      if v_a_reply is null then
        raise exception 'the reply of an answer draft does not exist' using errcode = '23514';
      end if;
      if v_a_reply ->> 'org_id' is distinct from v_row ->> 'org_id' then
        raise exception 'the reply of an answer draft must belong to the same organization' using errcode = '23514';
      end if;
      if v_a_reply ->> 'company_id' is distinct from v_row ->> 'company_id' then
        raise exception 'the reply of an answer draft must belong to the same company' using errcode = '23514';
      end if;
      if coalesce(v_a_reply ->> 'class', '') not in ('INTERESTED', 'QUESTION') then
        raise exception 'only an INTERESTED or QUESTION reply is answered' using errcode = '23514';
      end if;
      if coalesce(v_a_reply ->> 'state', '') not in ('CLASSIFIED', 'ANSWERED') then
        raise exception 'only a classified or answered reply is answered' using errcode = '23514';
      end if;
      if coalesce(jsonb_array_length(v_a_reply -> 'hand_over'), 0) <> 0 then
        raise exception 'a reply with a hand-over reason is answered by a person' using errcode = '23514';
      end if;
    elsif tg_op = 'UPDATE' then
      -- the reply an answer follows never changes; it only becomes null when the reply is deleted (the foreign key sets it null)
      if v_row ->> 'reply_to_id' is not null and v_row -> 'reply_to_id' is distinct from v_old -> 'reply_to_id' then
        raise exception 'draft field reply_to_id cannot be changed' using errcode = '23514';
      end if;
    end if;

    -- any answer that ENTERS the approved state (a person's approval and the autopilot's alike)
    if v_a_seq = '3' and v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED' then
      select to_jsonb(r) into v_a_reply from public.replies r where r.id::text = v_row ->> 'reply_to_id';
      if v_a_reply is null then
        raise exception 'an answer whose reply is gone cannot be approved' using errcode = '23514';
      end if;
      if exists (
        select 1 from public.replies r join public.outreach_contacts c on c.id = r.contact_id
        where r.id::text = v_row ->> 'reply_to_id' and c.do_not_contact
      ) then
        raise exception 'an answer for a contact who asked to be left alone cannot be approved' using errcode = '23514';
      end if;

      if v_row ->> 'approved_via' = 'autopilot' then
        -- the switch and the saved booking link
        if not exists (
          select 1 from public.autopilot_settings s
          where s.org_id::text = v_row ->> 'org_id' and s.answer_replies and length(btrim(coalesce(s.booking_link, ''))) > 0
        ) then
          raise exception 'the autopilot approves an answer only while answering is switched on and a booking link is saved' using errcode = '23514';
        end if;
        -- the reply is still one the system may answer
        if not exists (
          select 1 from public.replies r
          where r.id::text = v_row ->> 'reply_to_id' and r.state in ('CLASSIFIED', 'ANSWERED') and r.class in ('INTERESTED', 'QUESTION') and cardinality(r.hand_over) = 0
        ) then
          raise exception 'the autopilot approves an answer only for an INTERESTED or QUESTION reply with no hand-over reason' using errcode = '23514';
        end if;
        -- the conversation is open
        if not exists (
          select 1 from public.replies r join public.outreach_contacts c on c.id = r.contact_id
          where r.id::text = v_row ->> 'reply_to_id' and not c.do_not_contact and c.thread_closed_at is null
        ) then
          raise exception 'the autopilot does not approve an answer in a conversation that is closed' using errcode = '23514';
        end if;
        -- the country is known (Germany and the blocked statuses are refused by the autopilot block below)
        if not exists (
          select 1 from public.companies c
          where c.id::text = v_row ->> 'company_id' and btrim(coalesce(c.country::text, '')) <> ''
        ) then
          raise exception 'the autopilot does not approve an answer for a company with no known country' using errcode = '23514';
        end if;
        -- at most AUTOPILOT_REPLY_TURN_LIMIT (4) answers of one conversation: the answers of this contact that were approved already (this one not counted)
        select count(*) into v_a_turns
        from public.drafts d join public.replies r on r.id = d.reply_to_id
        where d.sequence = 3 and d.state in ('APPROVED', 'EXPORTED') and d.org_id::text = v_row ->> 'org_id'
          and d.id::text <> v_row ->> 'id' and r.contact_id::text = v_a_reply ->> 'contact_id';
        if v_a_turns >= 4 then
          raise exception 'the autopilot approves at most 4 answers in one conversation' using errcode = '23514';
        end if;
      end if;
    end if;
  end;
  -- <<< CR-018 phase F4: answers to replies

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

-- ---------- 2. Trigger (as the earlier files left it; restated so this file stands alone) ----------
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
