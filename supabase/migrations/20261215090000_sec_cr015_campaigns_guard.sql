-- CR-015 phase C (WS-SEC, written by WS-BE in the WS-SEC block for review): campaigns and campaign_companies. Deny-by-default grants, the guard triggers, the archive trigger, and a
-- NEW version of the phase A outreach guard that learns one rule about campaigns (project-docs/cr015-kickoff.md decisions 8, 9, 14, 15 and "Phase C design" items 2, 3 and 7;
-- lib/contracts/campaign.ts; milestone-05b-outreach C15-S01).
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after 20261215070000_be_cr015_campaigns.sql (the tables) and after phase A's
-- 20261215030000_sec_cr015_outreach_guard.sql (the function it replaces). Every function reads its columns through to_jsonb(new) / to_jsonb(old), and the grants and triggers sit
-- behind to_regclass, so the file compiles when a table is not there yet and re-running it attaches what is missing.
--
-- Principle (same as drafts and outreach_messages, ERR-CO-025): THE SERVER READS AND WRITES, A SIGNED-IN USER DOES NEITHER. Both tables are deny-by-default for `anon` and
-- `authenticated`: row level security is on, there is NO policy of any kind, and no table privilege goes to either role or to PUBLIC. The service role bypasses RLS and application
-- code can have a bug, so the guards below refuse what must never be stored, whoever writes (defence in depth).
--
-- What the guards refuse:
--   campaigns
--     INSERT  a channel outside email, linkedin, both; a status that is not ACTIVE (a campaign starts active).
--     UPDATE  a change of id, org_id or created_at (ever); a change of created_by (it may only become null: the foreign key does that when the account is deleted);
--             ARCHIVED -> ACTIVE (archived is final), a change of archived_at once set, a change of channel on an archived campaign (a rename is allowed).
--     BOTH    a channel or a status outside the lists. (The name rules, 1 to 80 trimmed characters without control characters, the archived_at pairing, and the name being unique
--             per organization ignoring case are table constraints and an index in 20261215070000.)
--   campaign_companies
--     INSERT  a campaign that does not exist; a campaign of ANOTHER organization than the row's org_id; a company of another organization or one that does not exist; a campaign that is
--             not ACTIVE (a new member only into an active campaign: the campaign row is locked FOR SHARE first, so an archive that commits at the same moment cannot slip a member
--             into it); a row that is already removed; a row whose `active` is not true.
--     UPDATE  a change of id, org_id, campaign_id, company_id or added_at (ever); a change of added_by (null only); a removal that is changed or undone (removed_at, once set, stays);
--             a removal from an ARCHIVED campaign (an archived campaign keeps its members); `active` going from false back to true (a company that joins again gets a new row).
--   campaign_companies.active and the archive: when a campaign becomes ARCHIVED, an AFTER trigger sets active to false for every member in the SAME transaction. See the note on the trigger.
--   outreach_messages (the replaced guard): see section 4. The one added rule: an outreach row's campaign must belong to the row's own organization; and once set, campaign_id
--     only ever becomes null (the foreign key's ON DELETE SET NULL), never another campaign: a later move never rewrites what was sent (decision 9).
-- NOT checked here (code only, lib/server/campaign-service.ts): the role of the caller (Reviewer or Admin); that a company is a lead (not SUPPRESSED, BLOCKED_EXISTING_CLIENT or
-- DUPLICATE) and is not in another active campaign before it is added (the partial unique index on (company_id) where active is the database half of that); the 200-company limit of one
-- call; that no campaign name, company name or message text enters an audit row.
-- ASSUMPTIONS (coordinator, please check against 20261215070000): public.campaigns has id, org_id, name, channel, status, created_by, created_at, archived_at; public.campaign_companies has
-- id, org_id, campaign_id, company_id, added_by, added_at, removed_at, removed_by, active; org_id, campaign_id and company_id reference organizations, campaigns and companies WITH ON DELETE
-- CASCADE (without it, deleting a company, a campaign or an organization that has a membership fails); created_by, added_by and removed_by reference auth.users with ON DELETE SET NULL
-- (the guards let them go to null only); outreach_messages.campaign_id references campaigns ON DELETE SET NULL. A delete is not guarded here: the retention job and the data-subject
-- runbook (M6) remove rows.
-- SECURITY DEFINER with a fixed empty search_path (scan rule S9). Idempotent: grants can be re-run, create or replace, drop trigger if exists.

-- ---------- 1. Grants: no signed-in read, no signed-in write; the server does both ----------
do $$
begin
  if to_regclass('public.campaigns') is not null then
    alter table public.campaigns enable row level security;   -- stated again so this file stands alone
    revoke all on public.campaigns from public;
    revoke all on public.campaigns from anon;
    revoke all on public.campaigns from authenticated;
    revoke all on public.campaigns from service_role;
    grant select, insert, update, delete on public.campaigns to service_role;
    comment on table public.campaigns is 'CR-015 (WS-SEC): deny-by-default for every signed-in user (RLS on, no policy, no table privilege for anon, authenticated or public); every read and write is server-side (service role, organization id from the verified session). Guard trigger private.cr015_check_campaigns() keeps the status, the channel and the identity columns consistent (archived is final); the name rules are table constraints.';
  end if;
  if to_regclass('public.campaign_companies') is not null then
    alter table public.campaign_companies enable row level security;
    revoke all on public.campaign_companies from public;
    revoke all on public.campaign_companies from anon;
    revoke all on public.campaign_companies from authenticated;
    revoke all on public.campaign_companies from service_role;
    grant select, insert, update, delete on public.campaign_companies to service_role;
    comment on table public.campaign_companies is 'CR-015 (WS-SEC): deny-by-default for every signed-in user (RLS on, no policy, no table privilege for anon, authenticated or public); every read and write is server-side. Guard trigger private.cr015_check_campaign_companies() keeps the organization, campaign and company consistent, lets a company join only an active campaign, and keeps `active` and the removal one-way; private.cr015_campaign_archived() frees the members when a campaign is archived.';
  end if;
end
$$;

-- ---------- 2. Guard: campaigns ----------
create or replace function private.cr015_check_campaigns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_field text;
  -- CAMPAIGN_CHANNELS and CAMPAIGN_STATUSES in lib/contracts/campaign.ts and outreach.ts.
  v_channels constant text[] := array['email', 'linkedin', 'both'];
  v_statuses constant text[] := array['ACTIVE', 'ARCHIVED'];
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'created_at'];
begin
  if v_row ->> 'channel' is null or not ((v_row ->> 'channel') = any (v_channels)) then
    raise exception 'a campaign channel is email, linkedin or both' using errcode = '23514';
  end if;
  if v_row ->> 'status' is null or not ((v_row ->> 'status') = any (v_statuses)) then
    raise exception 'a campaign is ACTIVE or ARCHIVED' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    if v_row ->> 'status' <> 'ACTIVE' then
      raise exception 'a new campaign is ACTIVE' using errcode = '23514';
    end if;
  else
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'campaign field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    -- who created it never changes; it only becomes null when that person's account is deleted
    if v_row -> 'created_by' is distinct from v_old -> 'created_by' and v_row ->> 'created_by' is not null then
      raise exception 'campaign field created_by cannot be changed' using errcode = '23514';
    end if;
    -- archiving is final: no way back to ACTIVE, the archive time stays, the channel stays (a rename is allowed)
    if v_old ->> 'status' = 'ARCHIVED' then
      if v_row ->> 'status' is distinct from 'ARCHIVED' then
        raise exception 'an archived campaign cannot be reopened' using errcode = '23514';
      end if;
      if v_row -> 'archived_at' is distinct from v_old -> 'archived_at' then
        raise exception 'campaign field archived_at cannot be changed' using errcode = '23514';
      end if;
      if v_row ->> 'channel' is distinct from v_old ->> 'channel' then
        raise exception 'an archived campaign keeps its channel' using errcode = '23514';
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.cr015_check_campaigns() from public, anon, authenticated;

-- ---------- 3. Guard: campaign_companies, and the archive trigger ----------
create or replace function private.cr015_check_campaign_companies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_campaign jsonb;
  v_field text;
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'campaign_id', 'company_id', 'added_at'];
begin
  if tg_op = 'INSERT' then
    -- FOR SHARE: a concurrent archive (an UPDATE of this campaign row) waits for this insert, or this insert waits for it and then sees ARCHIVED.
    select to_jsonb(k) into v_campaign from public.campaigns k where k.id::text = v_row ->> 'campaign_id' for share;
    if v_campaign is null then
      raise exception 'a campaign member must belong to an existing campaign' using errcode = '23514';
    end if;
    if v_campaign ->> 'org_id' is distinct from v_row ->> 'org_id' then
      raise exception 'a campaign member must belong to a campaign of its own organization' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.companies c
      where c.id::text = v_row ->> 'company_id' and c.org_id::text = v_row ->> 'org_id'
    ) then
      raise exception 'a campaign member must be a company of its own organization' using errcode = '23514';
    end if;
    if v_campaign ->> 'status' is distinct from 'ACTIVE' then
      raise exception 'a company can only join an active campaign' using errcode = '23514';
    end if;
    if v_row ->> 'removed_at' is not null or v_row ->> 'removed_by' is not null then
      raise exception 'a new campaign member has not been removed' using errcode = '23514';
    end if;
    if v_row ->> 'active' is distinct from 'true' then
      raise exception 'a new member of an active campaign is active' using errcode = '23514';
    end if;
  else
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'campaign member field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    -- who added it never changes; it only becomes null when that person's account is deleted
    if v_row -> 'added_by' is distinct from v_old -> 'added_by' and v_row ->> 'added_by' is not null then
      raise exception 'campaign member field added_by cannot be changed' using errcode = '23514';
    end if;
    -- a removal is final: removed_at never changes or clears once set (who removed it may only become null)
    if v_old ->> 'removed_at' is not null then
      if v_row -> 'removed_at' is distinct from v_old -> 'removed_at' then
        raise exception 'a removal cannot be changed or undone' using errcode = '23514';
      end if;
      if v_row -> 'removed_by' is distinct from v_old -> 'removed_by' and v_row ->> 'removed_by' is not null then
        raise exception 'campaign member field removed_by cannot be changed' using errcode = '23514';
      end if;
    elsif v_row ->> 'removed_at' is not null then
      -- a company leaves the campaign: not from an archived one (it keeps its members)
      if exists (
        select 1 from public.campaigns k
        where k.id::text = v_row ->> 'campaign_id' and k.status = 'ARCHIVED'
      ) then
        raise exception 'a member of an archived campaign cannot be removed' using errcode = '23514';
      end if;
    end if;
    -- active only ever goes from true to false: a company that joins again gets a new row
    if v_old ->> 'active' = 'false' and v_row ->> 'active' = 'true' then
      raise exception 'a campaign member that left, or whose campaign was archived, is never active again' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.cr015_check_campaign_companies() from public, anon, authenticated;

-- Archiving frees the companies. This is an AFTER trigger on campaigns rather than a rule inside the guard, and the reason: the guards only REFUSE (they never write another table), the status
-- change and the release of the members must be ONE atomic step whoever archives (the service role, a console, a later job), and an AFTER trigger sees the final row and runs in the
-- statement's own transaction, so no half-archived campaign can exist, in which an ARCHIVED campaign would still hold active members and block the unique index on (company_id) where
-- active. Its update passes through the guard above (active true to false is allowed; removed_at stays null: the members stay members of the archived campaign).
create or replace function private.cr015_campaign_archived()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := to_jsonb(old);
begin
  if v_new ->> 'status' = 'ARCHIVED' and v_old ->> 'status' is distinct from 'ARCHIVED' then
    update public.campaign_companies set active = false where campaign_id = (v_new ->> 'id')::uuid and active;
  end if;
  return null;
end;
$$;

revoke all on function private.cr015_campaign_archived() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.campaigns') is not null then
    drop trigger if exists campaigns_guard on public.campaigns;
    create trigger campaigns_guard
      before insert or update on public.campaigns
      for each row execute function private.cr015_check_campaigns();
    drop trigger if exists campaigns_archive_frees_members on public.campaigns;
    create trigger campaigns_archive_frees_members
      after update of status on public.campaigns
      for each row execute function private.cr015_campaign_archived();
  end if;
  if to_regclass('public.campaign_companies') is not null then
    drop trigger if exists campaign_companies_guard on public.campaign_companies;
    create trigger campaign_companies_guard
      before insert or update on public.campaign_companies
      for each row execute function private.cr015_check_campaign_companies();
  end if;
end
$$;

-- ---------- 4. The outreach guard, replaced ----------
-- The function private.cr015_check_outreach_messages() was created in 20261215030000_sec_cr015_outreach_guard.sql. A migration that was applied is never edited, so this file replaces it
-- (create or replace, same name, same signature, same trigger function, so the trigger keeps working and is re-created below like the phase B bell guard does) with the SAME body plus ONE
-- rule, between the two marker comments: an outreach row's campaign must belong to the row's own organization, and once campaign_id is set it only ever becomes null. Every other
-- line, constant, check and error is the phase A text word for word (tests/security/sql-policies-cr015-campaigns.test.ts compares them). Same security properties: SECURITY DEFINER,
-- empty search_path, not callable by API roles, every refusal a check violation (23514).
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
