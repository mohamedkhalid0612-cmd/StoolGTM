-- CR-015 phase C (WS-BE): campaigns. TWO NEW tables and one foreign key; no existing table is changed except the one constraint on outreach_messages.campaign_id.
-- Contract: lib/contracts/campaign.ts (and CampaignRef in lib/contracts/outreach.ts). Rules: project-docs/cr015-kickoff.md decisions 8, 9, 14 to 17 and "Phase C design".
--
--   campaigns          : a named group of companies. `name` is 1 to 80 characters, trimmed, plain text (no control characters, so no line break), and unique per organization
--                        WITHOUT regard to case (unique index on org_id and lower(name)). `channel` is a label for the person (email, linkedin or both): Mark as sent
--                        still takes its own channel. `status` is ACTIVE or ARCHIVED; archiving is final (the guard in 20261215090000_sec_cr015_campaigns_guard.sql refuses
--                        ACTIVE again), and archived_at is null while ACTIVE and set when ARCHIVED (a check below). created_by is never sent to the browser.
--   campaign_companies : one row per time a company joined a campaign. The pair (campaign, company) may appear again after a removal, so a removed row stays as history:
--                        a MEMBER is a row with removed_at null, and at most one such row exists per pair (partial unique index).
--   active             : true ONLY while the company is a current member of an ACTIVE campaign. It exists for one job: a company is in at most ONE active campaign, which a
--                        partial unique index on (company_id) where active enforces in the database whoever writes. Removing a company sets it false (the service does, in the
--                        same update as removed_at), archiving a campaign sets it false for every member (an AFTER trigger in the guard migration: one transaction with the
--                        status change). A member of an ARCHIVED campaign stays a member (removed_at null) with active false: the archived campaign keeps its members and its
--                        numbers and frees the companies. Nothing ever sets it back to true: a company that joins again gets a NEW row.
--   outreach_messages.campaign_id : the foreign key that phase A left out (the column exists since 20261215010000, always null until now). ON DELETE SET NULL, and the reason:
--                        no campaign is deleted by the product (archiving keeps it), but the retention job, the data-subject runbook (M6) or an organization delete may remove one.
--                        CASCADE would destroy sent-message records (what a person did) because a grouping went away; RESTRICT / NO ACTION would make an organization or test
--                        cleanup fail depending on the order the cascades run in. SET NULL keeps every record and only loses the link to the group that is gone.
--
-- Counts: the funnel numbers are read from these tables and from drafts and outreach_messages by the server, never from the audit log (CR-012 decision 3).
-- No company name, no contact and no message text is stored here: a campaign holds its own name and company ids (decision 14). The tables join the retention table (NFR-PRIV-2) and
-- the data-subject runbook in M6: a company's membership rows go with the company (on delete cascade), a campaign's go with it, an organization's go with it.
-- Row security: ON, NO policy, NO grant to anon or authenticated (deny by default). Every read and every write is made by the server with the service role, filtered by the
-- verified organization id, exactly like `drafts` and `outreach_messages` (ERR-CO-025). WS-SEC owns the guard triggers and the final grants in
-- 20261215090000_sec_cr015_campaigns_guard.sql, which uses exactly the column names below.
-- `audit_events.action` is plain text (no check, no enum), so CAMPAIGN_CREATED, CAMPAIGN_UPDATED, CAMPAIGN_COMPANY_ADDED and CAMPAIGN_COMPANY_REMOVED need no change there.
-- Their details hold ids, counts and what changed (never a campaign name or a company name).
-- NOT APPLIED by WS-BE: the coordinator applies it only after the owner's separate yes (dry run first), after 20261215010000 (outreach_messages), which it needs.

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  channel text not null check (channel in ('email', 'linkedin', 'both')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ARCHIVED')),
  created_by uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  archived_at timestamptz null,
  -- 1 to 80 characters after trimming, plain text: no control character (a line break or a tab has no place in a name).
  constraint campaigns_name_chk check (name = btrim(name) and char_length(name) between 1 and 80 and name !~ '[[:cntrl:]]'),
  -- Active campaigns have no archive time; archived ones always have one.
  constraint campaigns_archived_chk check ((status = 'ACTIVE' and archived_at is null) or (status = 'ARCHIVED' and archived_at is not null))
);

-- A name is unique per organization, compared without regard to case.
create unique index if not exists campaigns_org_name_key on public.campaigns (org_id, lower(name));
-- The list reads one organization's campaigns by status, newest first; the foreign key from organizations needs the leading org_id.
create index if not exists campaigns_org_status_created_idx on public.campaigns (org_id, status, created_at desc);

create table if not exists public.campaign_companies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  added_by uuid null references auth.users (id) on delete set null,
  added_at timestamptz not null default now(),
  removed_at timestamptz null,
  removed_by uuid null references auth.users (id) on delete set null,
  active boolean not null default true,
  -- A company that left is no longer active, and a person who removed it is only recorded together with the time.
  constraint campaign_companies_removed_active_chk check (removed_at is null or active = false),
  constraint campaign_companies_removed_by_chk check (removed_by is null or removed_at is not null)
);

-- A company is in at most ONE ACTIVE campaign (decision 8), whoever writes.
create unique index if not exists campaign_companies_active_company_key on public.campaign_companies (company_id) where active;
-- A company is a current member of a campaign at most once; a removed row (history) does not count, so the pair may appear again after a removal. It also serves the members read
-- (campaign_id, then company_id) for current members.
create unique index if not exists campaign_companies_member_key on public.campaign_companies (campaign_id, company_id) where removed_at is null;
-- The detail page lists the newest added first; the history of removed rows is read the same way, and the foreign key from campaigns cascades through it.
create index if not exists campaign_companies_campaign_added_idx on public.campaign_companies (campaign_id, added_at desc);
-- The foreign key from companies cascades through it, and the company page looks its memberships up by company.
create index if not exists campaign_companies_company_idx on public.campaign_companies (company_id);
-- The foreign key from organizations cascades through it.
create index if not exists campaign_companies_org_idx on public.campaign_companies (org_id);

-- The Outreach page limited to one campaign (GET /api/outreach?campaign_id=), the funnel's sent / replied / meetings / follow-ups, and the SET NULL action of the foreign key below.
do $$
begin
  if to_regclass('public.outreach_messages') is not null then
    create index if not exists outreach_messages_campaign_idx on public.outreach_messages (campaign_id, sent_on desc) where campaign_id is not null;
    if not exists (
      select 1 from pg_constraint
      where conname = 'outreach_messages_campaign_id_fkey' and conrelid = 'public.outreach_messages'::regclass
    ) then
      -- Every existing row has campaign_id null (phase A never set it), so the constraint is satisfied by all of them.
      alter table public.outreach_messages
        add constraint outreach_messages_campaign_id_fkey foreign key (campaign_id) references public.campaigns (id) on delete set null;
    end if;
    comment on column public.outreach_messages.campaign_id is 'CR-015 (WS-BE): the company''s active campaign when it was marked as sent; never changed afterwards (the guard refuses it). Foreign key to campaigns, ON DELETE SET NULL.';
  end if;
end
$$;

alter table public.campaigns enable row level security;
alter table public.campaign_companies enable row level security;

-- No policy on purpose: a user session reads and writes nothing here (deny by default). The service role bypasses RLS.
revoke all on public.campaigns from anon, authenticated;
revoke all on public.campaign_companies from anon, authenticated;
grant select, insert, update on public.campaigns to service_role;
grant select, insert, update on public.campaign_companies to service_role;

comment on table public.campaigns is 'CR-015 (WS-BE): a named group of companies (name unique per organization ignoring case, channel email, linkedin or both, ACTIVE or ARCHIVED; archiving is final). Server only (service role, filtered by organization); no user access.';
comment on column public.campaigns.created_by is 'CR-015 (WS-BE): who created it. Never sent to the browser. Null once the account is deleted.';
comment on table public.campaign_companies is 'CR-015 (WS-BE): one row per time a company joined a campaign (removed rows stay as history). `active` is true only while the company is a current member of an ACTIVE campaign: at most one such row per company. Server only; no user access.';
comment on column public.campaign_companies.active is 'CR-015 (WS-BE): true only while the company is a current member of an ACTIVE campaign. Set false on removal and when the campaign is archived; never set back to true.';
