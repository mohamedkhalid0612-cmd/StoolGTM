-- CR-018 phase F3 (WS-BE-2): an outreach outcome can be set by the SYSTEM (the Autopilot read a reply). One new column, one new check and a NEW version of the outreach guard. Contract: lib/contracts/outreach.ts
-- (`outcome_source` on OutreachMessageView); code: recordOutcomeAsSystem in lib/server/outreach-service.ts. NOT APPLIED: the coordinator applies it only after a dry run and the owner's separate yes. It sorts
-- after 20261215170000_sec_cr016_linkedin_guard.sql (the file that last defined the function it replaces).
--
-- Why a new file: the function private.cr015_check_outreach_messages() was last defined in section 7 of 20261215170000_sec_cr016_linkedin_guard.sql. A migration that was applied is never edited, so this file
-- replaces it (create or replace, same name, same signature, same trigger function, so the trigger keeps working and is re-created below) with the SAME text EXCEPT the block between the two CR-018 marker
-- comments, which replaces the CR-015 outcome block. Every other line, constant, check and error is the CR-016 text word for word (tests/security/sql-policies-cr018-f3.test.ts compares them).
--
-- What changes:
--   outcome_source : 'person' or 'autopilot', null exactly while there is no outcome (and on a row written before this file that has no recorded source: backfilled below). `outcome_by` is already nullable
--                    (20261215010000): an outcome set by the system has no person. The table check below says: no outcome, no source; the system's outcomes have no person.
--   the guard      : the CR-015 rule "an outcome is set together with outcome_at and outcome_by" becomes "...with outcome_at, and with outcome_by when a person set it". For an outcome set or changed by the SYSTEM
--                    (source 'autopilot'): outcome_by must be null; the outcome is REPLIED or MEETING only; a MEETING is never lowered (an update of a MEETING record to anything else by the system is refused). A person
--                    still sets, changes and clears an outcome exactly as before (their id, their time), and may overwrite what the system set.
--   Who may write 'autopilot': the table is deny-by-default (RLS on, no policy, grants only to service_role), so only the server can write at all; the rules above refuse a person's id on a system outcome and a
--   system outcome of any other kind. Nothing here lets a signed-in user write anything.
-- NOT checked here (code only): that a record's outcome is compared before it is changed (updateOutreach is a compare-and-set on the outcome), the audit row, the follow-up clearing in code (the CR-015 rule that a
-- REPLIED, MEETING or BOUNCED outcome never keeps a follow-up date stays in the guard unchanged).
-- ORDER OF DEPLOYMENT: apply this file together with the server code of the same change (the person's `setOutcome` then writes `outcome_source` 'person', and clears it together with the outcome). An older
-- server that clears an outcome without clearing `outcome_source` is refused by the check and the guard (a clear error, never a wrong row).
-- SECURITY DEFINER with a fixed empty search_path (scan rule S9), not callable by API roles, every refusal a check violation (23514). Idempotent: add column if not exists, create or replace, drop trigger if exists.

-- ---------- 1. The column ----------
alter table public.outreach_messages add column if not exists outcome_source text null;

-- A row written before this file: a person set its outcome (the old guard required a person). Done BEFORE the function is replaced, so the CR-016 guard (which this update does not touch: the outcome is
-- unchanged) lets it through.
update public.outreach_messages set outcome_source = 'person' where outcome is not null and outcome_source is null;

alter table public.outreach_messages drop constraint if exists outreach_messages_outcome_source_chk;
alter table public.outreach_messages add constraint outreach_messages_outcome_source_chk check (
  -- no outcome, no source; an outcome has one of the two sources (null only for a row an older server wrote after the backfill above: a person set it, and the guard below still asks for that person)
  (outcome is null and outcome_source is null) or (outcome is not null and (outcome_source is null or outcome_source in ('person', 'autopilot')))
);
alter table public.outreach_messages drop constraint if exists outreach_messages_outcome_system_chk;
alter table public.outreach_messages add constraint outreach_messages_outcome_system_chk check (
  -- the system's outcome has no person and is REPLIED or MEETING
  outcome_source is distinct from 'autopilot' or (outcome_by is null and outcome in ('REPLIED', 'MEETING'))
);

comment on column public.outreach_messages.outcome_source is 'CR-018 (WS-BE-2): who set the outcome: person, or autopilot (the system read a reply). Null exactly while there is no outcome.';

-- ---------- 2. The outreach guard, replaced ----------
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
  -- >>> CR-018 phase F3: who set an outcome, and what the system may set
  v_source text := v_row ->> 'outcome_source';
  v_sources constant text[] := array['person', 'autopilot'];
  v_system_outcomes constant text[] := array['REPLIED', 'MEETING'];
  -- <<< CR-018 phase F3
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

  -- >>> CR-018 phase F3: the outcome and who set it (replaces the CR-015 outcome block)
  -- the outcome: one of the four, or none; its time, its person and its source are set and cleared together with it
  if v_outcome is not null and not (v_outcome = any (v_outcomes)) then
    raise exception 'an outreach outcome is REPLIED, MEETING, NO_REPLY, BOUNCED or none' using errcode = '23514';
  end if;
  if v_source is not null and not (v_source = any (v_sources)) then
    raise exception 'an outcome source is person or autopilot' using errcode = '23514';
  end if;
  if v_outcome is null then
    if v_row ->> 'outcome_at' is not null or v_row ->> 'outcome_by' is not null or v_source is not null then
      raise exception 'outcome_at, outcome_by and outcome_source are cleared together with the outcome' using errcode = '23514';
    end if;
  elsif tg_op = 'INSERT' or v_old ->> 'outcome' is distinct from v_outcome or v_old ->> 'outcome_source' is distinct from v_source then
    -- an outcome was set or changed (by a person, or by the system)
    if v_row ->> 'outcome_at' is null then
      raise exception 'an outcome is set together with outcome_at' using errcode = '23514';
    end if;
    if v_source = 'autopilot' then
      -- the system: no person on it; REPLIED or MEETING only; a MEETING is never lowered
      if v_row ->> 'outcome_by' is not null then
        raise exception 'an outcome set by the system has no person' using errcode = '23514';
      end if;
      if not (v_outcome = any (v_system_outcomes)) then
        raise exception 'the system sets only REPLIED or MEETING' using errcode = '23514';
      end if;
      if tg_op = 'UPDATE' and v_old ->> 'outcome' = 'MEETING' and v_outcome is distinct from 'MEETING' then
        raise exception 'the system never lowers a meeting' using errcode = '23514';
      end if;
    else
      -- a person: their id is on it (it becomes null later only when their account is deleted)
      if v_row ->> 'outcome_by' is null then
        raise exception 'an outcome set by a person needs outcome_by' using errcode = '23514';
      end if;
    end if;
  end if;
  -- <<< CR-018 phase F3: the outcome and who set it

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

-- The bell lists the meetings of its window (lib/server/notifications-store.ts, kind meeting_booked): one small index over the rows that have the outcome MEETING. Idempotent.
create index if not exists outreach_messages_org_meeting_idx on public.outreach_messages (org_id, outcome_at) where outcome = 'MEETING';
