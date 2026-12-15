-- CR-015 outreach workspace, phase A (WS-BE). One NEW table; nothing existing is changed.
-- Contract: lib/contracts/outreach.ts. Rules: project-docs/cr015-kickoff.md decisions 1 to 5, 7, 9, 10, 14 and 15.
--
--   outreach_messages : one row per draft that a PERSON marked as sent, in their own mailbox or on LinkedIn. The product sends nothing: this row records what
--                       the person did. `unique (draft_id)` is the real guard against two clicks at the same moment: the second insert is refused by the
--                       database and the server answers a plain 409 ("already marked as sent"), never a 500.
--   draft_id          : the EXPORTED draft that was sent (the guard in 20261215030000_sec_cr015_outreach_guard.sql refuses any other state).
--   channel           : 'email' or 'linkedin', chosen by the person at Mark as sent (decision 4).
--   sent_on           : the day the person sent it (a date, not a time). The server checks it is not in the future and not more than 365 days back.
--   sent_by           : who marked it. Never sent to the browser (the views only say "you" or not). Null once that person's account is deleted.
--   outcome           : null ("none yet"), REPLIED, MEETING, NO_REPLY or BOUNCED (FR-OUT-1). outcome_at and outcome_by say when and by whom it was set; all three
--                       are cleared together. A REPLIED, MEETING or BOUNCED outcome never keeps a follow-up date (decision 5): a check below and the guard agree.
--   follow_up_on      : the day the person wants to be reminded (a date). Reminders only: nothing is sent (decision 7).
--   campaign_id       : the company's active campaign when the message was marked as sent (decision 9). NO foreign key yet: phase C adds the campaigns table and
--                       the constraint in its own migration. Until then it stays null.
--
-- No contact name, address or LinkedIn URL is stored (decision 14): an outcome belongs to the company. No message text is stored here either; the text is in `drafts`.
-- The new table joins the retention table (NFR-PRIV-2) and the data-subject runbook in M6: a company's rows go with the company (on delete cascade).
-- Row security: ON, NO policy, NO grant to anon or authenticated (deny by default). Every read and every write is made by the server with the service role,
-- filtered by the verified organization id, exactly like `drafts` and `draft_persona_scores` (ERR-CO-025). WS-SEC owns the guard trigger and the final grants in
-- 20261215030000_sec_cr015_outreach_guard.sql, which uses exactly the column names below.
-- `audit_events.action` is plain text (no check, no enum), so the three new actions OUTREACH_MARKED_SENT, OUTREACH_OUTCOME_SET and OUTREACH_FOLLOW_UP_SET need no
-- change there. Their details hold ids, the channel, the outcome and its previous value and the dates only. Never a message, a subject or a quote.
-- NOT APPLIED by WS-BE: the coordinator applies it only after the owner's separate yes (dry run first).

create table if not exists public.outreach_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  draft_id uuid not null references public.drafts (id) on delete cascade,
  channel text not null check (channel in ('email', 'linkedin')),
  sent_on date not null,
  sent_by uuid null references auth.users (id) on delete set null,
  outcome text null check (outcome is null or outcome in ('REPLIED', 'MEETING', 'NO_REPLY', 'BOUNCED')),
  outcome_at timestamptz null,
  outcome_by uuid null references auth.users (id) on delete set null,
  follow_up_on date null,
  campaign_id uuid null,
  created_at timestamptz not null default now(),
  unique (draft_id),
  -- No outcome: no time and no person. An outcome always has its time (its person is null only after that person's account was deleted).
  constraint outreach_messages_outcome_pair_chk check (
    (outcome is null and outcome_at is null and outcome_by is null) or (outcome is not null and outcome_at is not null)
  ),
  -- A reminder is never set for a day before the message was sent, and a reply, a meeting or a bounce ends the reminders (decision 5).
  constraint outreach_messages_follow_up_chk check (follow_up_on is null or follow_up_on >= sent_on),
  constraint outreach_messages_follow_up_ends_chk check (follow_up_on is null or outcome is null or outcome = 'NO_REPLY')
);

-- The Outreach page lists the newest sent date first; Home and the page count them by organization.
create index if not exists outreach_messages_org_sent_on_idx on public.outreach_messages (org_id, sent_on desc);
-- The Due list, the Due card and the bell read the messages that still wait for an outcome, by follow-up date.
create index if not exists outreach_messages_org_follow_up_idx on public.outreach_messages (org_id, follow_up_on) where outcome is null;
-- The company page lists one company's messages; the foreign key from companies needs an index to cascade cheaply.
create index if not exists outreach_messages_org_company_idx on public.outreach_messages (org_id, company_id);

alter table public.outreach_messages enable row level security;

-- No policy on purpose: a user session reads and writes nothing here (deny by default). The service role bypasses RLS.
revoke all on public.outreach_messages from anon, authenticated;
grant select, insert, update on public.outreach_messages to service_role;

comment on table public.outreach_messages is 'CR-015 (WS-BE): one draft that a person marked as sent (email or LinkedIn), with the outcome and the follow-up date. Records what a person did; the product sends nothing. Server only (service role, filtered by organization); no user access.';
comment on column public.outreach_messages.sent_by is 'CR-015 (WS-BE): who marked it as sent. Never sent to the browser. Null once the account is deleted.';
comment on column public.outreach_messages.campaign_id is 'CR-015 (WS-BE): the company''s active campaign when it was marked as sent (phase C adds the foreign key). Null until then.';
