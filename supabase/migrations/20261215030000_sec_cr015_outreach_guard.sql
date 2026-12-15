-- CR-015 phase A (1/1): outreach_messages. Deny-by-default grants and the guard trigger (project-docs/cr015-kickoff.md decisions 1 to 5, 7, 14, 15; milestone-05b-outreach C15-S01).
-- NOT APPLIED: written by WS-BE in the WS-SEC block for WS-SEC to review; the coordinator applies it only after the owner's separate yes (dry run first). It sorts after the
-- WS-BE migration 20261215010000_be_cr015_outreach_messages.sql that creates the table, and it reads every column through to_jsonb(new) / to_jsonb(old), so it also compiles when
-- the table is not there yet (the function is created, the grants and the trigger sit behind to_regclass, and re-running this file attaches them later).
--
-- Principle (same as drafts and draft_persona_scores, ERR-CO-025): THE SERVER READS AND WRITES, A SIGNED-IN USER DOES NEITHER. An outreach row says which company was contacted, on
-- which channel, on which day, by whom, and what happened. Every read goes through the server routes (roles applied, organization id from the verified session). The table is
-- deny-by-default for `anon` and `authenticated`: row level security is on, there is NO policy of any kind, and no table privilege is granted to either role or to PUBLIC.
-- The service role bypasses RLS and application code can have a bug, so the guard trigger below refuses what must never be stored, whoever writes (defence in depth).
--
-- What the guard refuses:
--   INSERT  a company of ANOTHER organization than the row's org_id, or a company that does not exist;
--           a draft of ANOTHER organization, a draft that does not exist, or a draft that belongs to a different company than the row's company_id;
--           a draft that is not in the state EXPORTED (only a draft that has left the product can be marked as sent, decision 1);
--           a channel other than email or linkedin.
--   UPDATE  a change of id, org_id, company_id, draft_id, channel, sent_on or created_at (ever); a change of sent_by (it may only become null, which is what the foreign key
--           does when that person's account is deleted; it can never be given to somebody else).
--   BOTH    an outcome outside REPLIED, MEETING, NO_REPLY, BOUNCED (null means "none yet");
--           outcome_at or outcome_by missing when an outcome is set or changed, and outcome_at or outcome_by still set when the outcome is cleared (they are set and cleared together);
--           a follow_up_on kept when the outcome is REPLIED, MEETING or BOUNCED (these end the reminders, decision 5).
-- NOT checked here (code only, lib/server/outreach-service.ts): the role of the caller (Reviewer or Admin); that the company is not suppressed, an existing client or on hold; that sent_on is
-- not in the future and not more than 365 days back, and that follow_up_on is within a year ahead (dates depend on the server's day); that the outcome list of the previous value is
-- audited; that an outcome may be changed freely (REPLIED to NO_REPLY and back are legal: a person corrects a mistake); that no message text, subject or quote enters an audit row.
-- ASSUMPTIONS (coordinator, please check against the WS-BE migration): public.outreach_messages has id, org_id, company_id, draft_id (unique), channel, sent_on, sent_by, outcome,
-- outcome_at, outcome_by, follow_up_on, campaign_id and created_at; org_id, company_id and draft_id reference organizations, companies and drafts WITH ON DELETE CASCADE (without it, deleting
-- a draft, a company or an organization that has an outreach row fails); sent_by and outcome_by reference auth.users with ON DELETE SET NULL (the guard lets sent_by go to null only).
-- campaign_id has no foreign key yet (phase C adds it and its own guard rule). A delete is not guarded here: the retention job and the data-subject runbook (M6) remove rows.
-- SECURITY DEFINER with a fixed search_path (scan rule S9). Idempotent: grants can be re-run, create or replace, drop trigger if exists.

-- ---------- 1. Grants: no signed-in read, no signed-in write; the server does both ----------
do $$
begin
  if to_regclass('public.outreach_messages') is not null then
    alter table public.outreach_messages enable row level security;   -- stated again so this file stands alone
    revoke all on public.outreach_messages from public;
    revoke all on public.outreach_messages from anon;
    revoke all on public.outreach_messages from authenticated;
    revoke all on public.outreach_messages from service_role;
    grant select, insert, update, delete on public.outreach_messages to service_role;
    comment on table public.outreach_messages is 'CR-015 (WS-SEC): deny-by-default for every signed-in user (RLS on, no policy, no table privilege for anon, authenticated or public); every read and write is server-side (service role, organization id from the verified session). Guard trigger private.cr015_check_outreach_messages() keeps the organization, company and draft consistent, requires an EXPORTED draft, and keeps the outcome and the follow-up date consistent.';
  end if;
end
$$;

-- ---------- 2. Guard trigger ----------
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
