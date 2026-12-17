-- CR-016 phase E1 (WS-BE): the LinkedIn companion, server side. Five NEW tables, one extra helper table, one new column on `outreach_messages`, and two functions that must be ONE database step each
-- (the atomic claim of a task, and the pairing of a device). Contract: lib/contracts/linkedin.ts. Design: project-docs/cr016-kickoff.md, "Phase E1 design" E1.2 to E1.6.
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after phase D's 20261215130000_sec_cr015_followup_guard.sql and before this phase's guard
-- 20261215170000_sec_cr016_linkedin_guard.sql. Nothing existing is dropped, renamed or rewritten; the outreach column has a default, so every existing row stays valid ('person').
--
--   outreach_contacts          : the people a Reviewer or Admin saved for a company (name, profile link) and where each one stands in LinkedIn (connection_state). PERSONAL DATA: a name and a link a person
--                                typed in. Visible to Reviewer and Admin only (the routes), never in an audit row or a log line, removed with the company (on delete cascade) and when the contact is removed.
--                                Unique per company and link; at most 10 per company (the guard in the next file counts them under a lock on the company row).
--   companion_devices          : one row per paired companion. `token_hash` is the SHA-256 of the device token; the token itself is shown ONCE and never stored. A revoked device keeps its row.
--   companion_pairings         : one-time pairing codes, stored as their SHA-256, valid for 10 minutes, used once.
--   companion_pairing_failures : one row per wrong pairing code, so that 300 wrong codes in 10 minutes lock pairing for everyone (counted here, in the database, so it holds across servers). It holds NO
--                                code, no address and no organization: a time only. Rows older than a day are removed by the function below.
--   linkedin_settings          : one row per organization (the primary key is org_id): switch, limits, window, expiry, pause, kill switch. No row means the defaults, switched off (the server says so).
--   linkedin_tasks             : the queue. Three kinds (CONNECT, CHECK_CONNECTION, MESSAGE) in one table; the state machine and the leases of E1.4. A MESSAGE carries the draft, its version and the SHA-256 of
--                                the text that was approved; the text itself is never copied here.
--   outreach_messages.source   : 'person' (a person pressed Mark as sent, the default and every existing row) or 'companion' (the companion delivered a message that a person approved and queued).
--   linkedin_claim_task(...)   : locks the settings row FOR UPDATE, checks the switches and every limit again, and takes ONE queued task for a device in the same transaction (E1.4: two devices can
--                                never exceed a limit together). Security invoker, fixed search_path, execute for the service role only.
--   companion_pair_device(...) : counts the wrong codes, uses a code once and creates the device in one step (E1.2). Same security properties.
--
-- No LinkedIn cookie, password or session is stored anywhere: the server never receives one. No message text is stored here (it is in `drafts`; the task keeps its hash).
-- Row security: ON for every table, NO policy, no privilege for anon, authenticated or public (deny by default). Every read and write is made by the server with the service role, filtered by the
-- verified organization id, exactly like `drafts` and `outreach_messages` (ERR-CO-025). The guards and the final grants are WS-SEC's file 20261215170000_sec_cr016_linkedin_guard.sql, which uses exactly the
-- column names below.
-- NOT checked here (code only: lib/server/linkedin-*.ts, lib/server/companion-*.ts): the role of the caller; that the feature is switched on, not paused and not killed before a task is queued; that a company is
-- not suppressed, an existing client, a duplicate or on hold; that a draft is APPROVED at its newest version and its LinkedIn text fits; the sending window and the weekday rule; the 90-day rule between two
-- connection requests; that no contact name, profile link, message text, token or pairing code enters an audit row, a log line or an error. The limits are counted again inside linkedin_claim_task.
-- ASSUMPTIONS (coordinator, please check): public.organizations, public.companies, public.drafts and public.outreach_messages exist with the columns of 20261215010000_be_cr015_outreach_messages.sql and
-- 20261215110000_be_cr015_followup_drafts.sql; auth.users exists. A task is deleted WITH its draft (`draft_id` is on delete cascade, like outreach_messages.draft_id), with its contact, its company, its
-- organization and its device (`device_id` is on delete cascade): a company or organization delete removes the drafts first, and a task that kept its draft (no action) or its device (set null while the
-- claim check demands a device) would make that statement fail on a row that is only deleted later in the same cascade. The product never deletes a draft or a device on its own (a device is revoked, not
-- deleted); only the company and organization cascades and the retention job do. The sending-window times are stored as `time` and are read back as HH:MM:SS; the server cuts them to HH:MM.

-- ---------- 1. Contacts ----------
create table if not exists public.outreach_contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null,
  profile_url text not null,
  connection_state text not null default 'NOT_CONNECTED',
  connection_changed_at timestamptz null,
  connection_checked_at timestamptz null,
  last_request_at timestamptz null,
  added_by uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  -- LINKEDIN_CONTACT_NAME_MAX in the contract: trimmed, 1 to 120 characters.
  constraint outreach_contacts_name_chk check (name = btrim(name) and char_length(name) between 1 and 120),
  -- LINKEDIN_PROFILE_URL_RE in the contract: the stored form of a personal profile link.
  constraint outreach_contacts_profile_url_chk check (profile_url ~ '^https://www\.linkedin\.com/in/[a-z0-9_%-]{3,100}$'),
  -- CONNECTION_STATES in the contract.
  constraint outreach_contacts_state_chk check (connection_state in ('NOT_CONNECTED', 'REQUEST_QUEUED', 'REQUEST_PENDING', 'CONNECTED', 'NOT_ACCEPTED', 'UNKNOWN')),
  -- The same person is saved once per company.
  constraint outreach_contacts_company_link_key unique (org_id, company_id, profile_url)
);

-- The company page lists one company's contacts; the foreign key from companies cascades through it.
create index if not exists outreach_contacts_org_company_idx on public.outreach_contacts (org_id, company_id, created_at);
-- The claim looks at the contacts whose request is pending (the expiry and the daily check), oldest request first.
create index if not exists outreach_contacts_org_state_idx on public.outreach_contacts (org_id, connection_state, last_request_at);

-- ---------- 2. Devices and pairing ----------
create table if not exists public.companion_devices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  label text not null,
  token_hash text not null,
  paired_by uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz null,
  revoked_at timestamptz null,
  -- DEVICE_LABEL_MAX in the contract.
  constraint companion_devices_label_chk check (label = btrim(label) and char_length(label) between 1 and 60),
  -- SHA-256 as 64 lower-case hex characters; never the token (DEVICE_TOKEN_RE in the contract).
  constraint companion_devices_token_hash_chk check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint companion_devices_token_hash_key unique (token_hash)
);

create index if not exists companion_devices_org_idx on public.companion_devices (org_id, created_at desc);

create table if not exists public.companion_pairings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  code_hash text not null,
  created_by uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz null,
  constraint companion_pairings_code_hash_chk check (code_hash ~ '^[0-9a-f]{64}$'),
  constraint companion_pairings_code_hash_key unique (code_hash),
  -- LINKEDIN_PAIRING_TTL_MINUTES in the contract: a code lasts at most 10 minutes.
  constraint companion_pairings_ttl_chk check (expires_at > created_at and expires_at <= created_at + interval '10 minutes'),
  -- A code is used once, and only before it ran out.
  constraint companion_pairings_used_chk check (used_at is null or (used_at >= created_at and used_at <= expires_at))
);

create index if not exists companion_pairings_org_idx on public.companion_pairings (org_id, created_at desc);

create table if not exists public.companion_pairing_failures (
  id bigint generated always as identity primary key,
  failed_at timestamptz not null default now()
);

create index if not exists companion_pairing_failures_at_idx on public.companion_pairing_failures (failed_at);

-- ---------- 3. Settings: one row per organization ----------
create table if not exists public.linkedin_settings (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  enabled boolean not null default false,
  -- LINKEDIN_LIMIT_DEFAULTS and LINKEDIN_LIMIT_CEILINGS in the contract (the minimum gap runs from LINKEDIN_MIN_GAP_FLOOR to its ceiling).
  message_daily integer not null default 20 check (message_daily between 0 and 40),
  message_hourly integer not null default 5 check (message_hourly between 0 and 10),
  min_gap_minutes integer not null default 4 check (min_gap_minutes between 2 and 60),
  connect_daily integer not null default 10 check (connect_daily between 0 and 25),
  connect_hourly integer not null default 2 check (connect_hourly between 0 and 5),
  connect_weekly integer not null default 50 check (connect_weekly between 0 and 100),
  check_daily integer not null default 40 check (check_daily between 0 and 100),
  window_start time not null default '08:00',
  window_end time not null default '18:00',
  weekdays_only boolean not null default true,
  timezone text not null default 'UTC',
  request_expiry_days integer not null default 21 check (request_expiry_days between 7 and 60),
  message_wait_days_after_accept integer not null default 1 check (message_wait_days_after_accept between 0 and 14),
  paused boolean not null default false,
  pause_reason text null,
  paused_at timestamptz null,
  kill_switch boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid null references auth.users (id) on delete set null,
  constraint linkedin_settings_window_chk check (window_start < window_end),
  -- PAUSE_REASONS in the contract; a pause always has its reason and its time, and no pause has neither.
  constraint linkedin_settings_pause_reason_chk check (pause_reason is null or pause_reason in ('MANUAL', 'NEEDS_PERSON', 'REPEATED_FAILURES')),
  constraint linkedin_settings_pause_pair_chk check ((paused and pause_reason is not null and paused_at is not null) or (not paused and pause_reason is null and paused_at is null)),
  constraint linkedin_settings_timezone_chk check (char_length(timezone) between 1 and 64)
);

-- ---------- 4. Tasks: the queue ----------
create table if not exists public.linkedin_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null,
  state text not null,
  company_id uuid not null references public.companies (id) on delete cascade,
  contact_id uuid not null references public.outreach_contacts (id) on delete cascade,
  -- on delete cascade, like outreach_messages.draft_id: a company or organization delete removes the drafts before the tasks (sibling cascades run in no fixed order), so a no-action key would fail there.
  draft_id uuid null references public.drafts (id) on delete cascade,
  draft_version integer null,
  text_hash text null,
  follow_up_days smallint null,
  queued_by uuid null references auth.users (id) on delete set null,
  queued_at timestamptz not null default now(),
  run_after timestamptz null,
  -- on delete cascade: linkedin_tasks_claim_chk demands a device while a task is CLAIMED, so `set null` would fail on a claimed task. The product never deletes a device (it revokes it).
  device_id uuid null references public.companion_devices (id) on delete cascade,
  claimed_at timestamptz null,
  lease_expires_at timestamptz null,
  finished_at timestamptz null,
  attempts smallint not null default 0,
  rehearsed_at timestamptz null,
  result_code text null,
  needs_person_code text null,
  outreach_id uuid null references public.outreach_messages (id) on delete set null,
  -- TASK_KINDS and TASK_STATES in the contract.
  constraint linkedin_tasks_kind_chk check (kind in ('CONNECT', 'CHECK_CONNECTION', 'MESSAGE')),
  constraint linkedin_tasks_state_chk check (state in ('QUEUED', 'WAITING_FOR_CONNECTION', 'CLAIMED', 'COMPLETED', 'FAILED', 'CANCELLED', 'NEEDS_PERSON')),
  -- A message carries its draft, the version that was approved and the hash of the text; a connection request or a check carries none of them.
  constraint linkedin_tasks_message_shape_chk check (
    (kind = 'MESSAGE' and draft_id is not null and draft_version is not null and draft_version >= 1 and text_hash is not null and text_hash ~ '^[0-9a-f]{64}$')
    or (kind <> 'MESSAGE' and draft_id is null and draft_version is null and text_hash is null and follow_up_days is null and run_after is null)
  ),
  constraint linkedin_tasks_follow_up_chk check (follow_up_days is null or follow_up_days in (3, 5, 7)),
  -- LINKEDIN_MAX_ATTEMPTS in the contract.
  constraint linkedin_tasks_attempts_chk check (attempts between 0 and 2 and (attempts = 0 or claimed_at is not null)),
  -- A claimed task has its device and its lease; every other task has no lease. A rehearsal marks a claimed task only.
  constraint linkedin_tasks_claim_chk check (
    (state = 'CLAIMED' and device_id is not null and lease_expires_at is not null) or (state <> 'CLAIMED' and lease_expires_at is null)
  ),
  constraint linkedin_tasks_rehearsal_chk check (rehearsed_at is null or state = 'CLAIMED'),
  -- A task that ended has its end time, and only such a task has one.
  constraint linkedin_tasks_finished_chk check ((state in ('COMPLETED', 'FAILED', 'CANCELLED', 'NEEDS_PERSON')) = (finished_at is not null)),
  -- A code is a fixed word (no free text, no page content): upper-case letters and underscores. A finished task that was not handed to a person has its code; an open task has none.
  -- (NEEDS_PERSON_CODES in the contract, DELIVERY_UNKNOWN included, are all such words; the server sets DELIVERY_UNKNOWN itself when the lease of a MESSAGE runs out.)
  constraint linkedin_tasks_result_code_chk check (
    (result_code is null or result_code ~ '^[A-Z_]{2,40}$')
    and (state in ('COMPLETED', 'FAILED', 'CANCELLED') or result_code is null)
    and (state not in ('COMPLETED', 'FAILED', 'CANCELLED') or result_code is not null)
  ),
  constraint linkedin_tasks_needs_person_chk check (
    (needs_person_code is null or needs_person_code ~ '^[A-Z_]{2,40}$')
    and ((state = 'NEEDS_PERSON') = (needs_person_code is not null))
  ),
  -- Only a delivered message points at the outreach record it created.
  constraint linkedin_tasks_outreach_chk check (outreach_id is null or (kind = 'MESSAGE' and state = 'COMPLETED'))
);

-- One live message task per draft: while it is queued, waiting, claimed or delivered, the draft cannot be queued again (a cancelled, failed or needs-person task can). The one needs-person task
-- that also counts is DELIVERY_UNKNOWN (the lease ran out, or the companion could not confirm the message): the message may already be in the person's inbox, so the draft is never queued again
-- until a person has looked at the conversation (marked as sent by hand, or sent by hand).
create unique index if not exists linkedin_tasks_live_message_key on public.linkedin_tasks (draft_id)
  where kind = 'MESSAGE' and (state in ('QUEUED', 'WAITING_FOR_CONNECTION', 'CLAIMED', 'COMPLETED') or (state = 'NEEDS_PERSON' and needs_person_code = 'DELIVERY_UNKNOWN'));
-- One open connection request and one open check per contact, whoever queues them and however fast.
create unique index if not exists linkedin_tasks_open_connect_key on public.linkedin_tasks (contact_id) where kind = 'CONNECT' and state in ('QUEUED', 'CLAIMED');
create unique index if not exists linkedin_tasks_open_check_key on public.linkedin_tasks (contact_id) where kind = 'CHECK_CONNECTION' and state in ('QUEUED', 'CLAIMED');
-- A device holds at most one task at a time (the database half of DEVICE_BUSY).
create unique index if not exists linkedin_tasks_device_claimed_key on public.linkedin_tasks (device_id) where state = 'CLAIMED';
-- The claim reads the queue by state, oldest first; the lists read by state and age.
create index if not exists linkedin_tasks_org_state_idx on public.linkedin_tasks (org_id, state, queued_at);
-- The limits count the real claims of the last eight days.
create index if not exists linkedin_tasks_org_claimed_idx on public.linkedin_tasks (org_id, claimed_at) where claimed_at is not null;
-- Three failures in a row: the most recent tasks a device finished.
create index if not exists linkedin_tasks_org_finished_idx on public.linkedin_tasks (org_id, finished_at desc) where state in ('COMPLETED', 'FAILED', 'NEEDS_PERSON');
-- The foreign keys from contacts and companies cascade through them.
create index if not exists linkedin_tasks_contact_idx on public.linkedin_tasks (contact_id);
create index if not exists linkedin_tasks_company_idx on public.linkedin_tasks (company_id);

-- ---------- 5. Who recorded a sent message ----------
alter table public.outreach_messages add column if not exists source text not null default 'person';
alter table public.outreach_messages drop constraint if exists outreach_messages_source_chk;
alter table public.outreach_messages add constraint outreach_messages_source_chk check (source in ('person', 'companion'));
-- The companion delivers LinkedIn messages only.
alter table public.outreach_messages drop constraint if exists outreach_messages_source_channel_chk;
alter table public.outreach_messages add constraint outreach_messages_source_channel_chk check (source = 'person' or channel = 'linkedin');

-- ---------- 6. Row security and the first grants (the final grants and the guards are in the next file) ----------
alter table public.outreach_contacts enable row level security;
alter table public.companion_devices enable row level security;
alter table public.companion_pairings enable row level security;
alter table public.companion_pairing_failures enable row level security;
alter table public.linkedin_settings enable row level security;
alter table public.linkedin_tasks enable row level security;

-- No policy on purpose: a user session reads and writes nothing here (deny by default). The service role bypasses RLS.
revoke all on public.outreach_contacts from anon, authenticated;
revoke all on public.companion_devices from anon, authenticated;
revoke all on public.companion_pairings from anon, authenticated;
revoke all on public.companion_pairing_failures from anon, authenticated;
revoke all on public.linkedin_settings from anon, authenticated;
revoke all on public.linkedin_tasks from anon, authenticated;
grant select, insert, update, delete on public.outreach_contacts to service_role;
grant select, insert, update on public.companion_devices to service_role;
grant select, insert, update, delete on public.companion_pairings to service_role;
grant select, insert, delete on public.companion_pairing_failures to service_role;
grant select, insert, update on public.linkedin_settings to service_role;
grant select, insert, update on public.linkedin_tasks to service_role;

comment on table public.outreach_contacts is 'CR-016 (WS-BE): a person a Reviewer or Admin saved for a company (name and LinkedIn profile link typed in by a person) and the state of the connection. PERSONAL DATA: never in an audit row or a log line; removed with the company and with a data-subject objection. Server only (service role, filtered by organization); no user access.';
comment on table public.companion_devices is 'CR-016 (WS-BE): a paired LinkedIn companion. token_hash is the SHA-256 of the device token (shown once, never stored). A revoked device keeps its row. Server only; no user access.';
comment on table public.companion_pairings is 'CR-016 (WS-BE): a one-time pairing code, stored as its SHA-256, valid for 10 minutes, used once. Server only; no user access.';
comment on table public.companion_pairing_failures is 'CR-016 (WS-BE): one row per wrong pairing code (a time only). 300 in 10 minutes lock pairing. Purged after a day by companion_pair_device. Server only; no user access.';
comment on table public.linkedin_settings is 'CR-016 (WS-BE): the companion''s switch, limits, sending window, expiry, pause and kill switch, one row per organization. No row means the defaults, switched off. Server only; no user access.';
comment on table public.linkedin_tasks is 'CR-016 (WS-BE): the companion''s queue (CONNECT, CHECK_CONNECTION, MESSAGE). A message keeps its draft, version and the SHA-256 of the approved text, never the text. No contact name, link or text. Server only; no user access.';
comment on column public.outreach_messages.source is 'CR-016 (WS-BE): person (a person pressed Mark as sent; the default) or companion (the LinkedIn companion delivered a message that a person approved and queued). Never changed afterwards (the guard refuses it).';

-- ---------- 7. The atomic claim ----------
-- One queued task for one device, in one transaction. The settings row is locked FOR UPDATE first, so two claims of the same organization run one after the other: the second one counts the first
-- one's claim. Returns jsonb: {"ok": true, "task": {...}} or {"ok": false, "reason": "..."} with a reason of the contract's list (DISABLED, KILL_SWITCH, PAUSED, DEVICE_BUSY, DAILY_LIMIT, HOURLY_LIMIT,
-- MIN_GAP) or DEVICE_REVOKED or TASK_TAKEN (another device or a cancel got the task first). The service has already checked the sending window, the draft, the company and the contact; this function
-- re-checks only what must not race: the switches, the device, the task's state and the counters. Limits (E1.4): the day is the calendar day of the settings' time zone; the hour is the last 60 minutes;
-- the week is the last 7 days (connection requests only); the minimum gap counts since the last claim of ANY kind by ANY device. A rehearsal marks the task and counts nothing.
-- A MESSAGE is claimed for real at most once (it may already be in the person's inbox when the lease runs out): a message with an attempt is never handed out again, rehearsal or not.
create or replace function public.linkedin_claim_task(
  p_org_id uuid,
  p_task_id uuid,
  p_device_id uuid,
  p_rehearse boolean,
  p_now timestamptz,
  p_lease_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  s public.linkedin_settings%rowtype;
  t public.linkedin_tasks%rowtype;
  v_day_start timestamptz;
  v_day_limit integer;
  v_hour_limit integer;
  v_day_count integer;
  v_hour_count integer;
  v_week_count integer;
  v_last timestamptz;
begin
  select * into s from public.linkedin_settings where org_id = p_org_id for update;
  if not found or not s.enabled then
    return jsonb_build_object('ok', false, 'reason', 'DISABLED');
  end if;
  if s.kill_switch then
    return jsonb_build_object('ok', false, 'reason', 'KILL_SWITCH');
  end if;
  if s.paused then
    return jsonb_build_object('ok', false, 'reason', 'PAUSED');
  end if;
  if not exists (select 1 from public.companion_devices d where d.id = p_device_id and d.org_id = p_org_id and d.revoked_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'DEVICE_REVOKED');
  end if;
  if exists (select 1 from public.linkedin_tasks x where x.org_id = p_org_id and x.device_id = p_device_id and x.state = 'CLAIMED') then
    return jsonb_build_object('ok', false, 'reason', 'DEVICE_BUSY');
  end if;

  select * into t from public.linkedin_tasks where id = p_task_id and org_id = p_org_id for update;
  if not found or t.state <> 'QUEUED' or (t.kind = 'MESSAGE' and t.attempts >= 1) or (not p_rehearse and t.attempts >= 2) then
    return jsonb_build_object('ok', false, 'reason', 'TASK_TAKEN');
  end if;
  if t.kind = 'MESSAGE' and not exists (
    select 1 from public.outreach_contacts c where c.id = t.contact_id and c.org_id = p_org_id and c.connection_state = 'CONNECTED'
  ) then
    return jsonb_build_object('ok', false, 'reason', 'TASK_TAKEN'); -- the contact is no longer connected: the service cancels the task at the next claim
  end if;

  -- the day is the calendar day in the settings' time zone
  v_day_start := date_trunc('day', p_now at time zone s.timezone) at time zone s.timezone;
  v_day_limit := case t.kind when 'CONNECT' then s.connect_daily when 'MESSAGE' then s.message_daily else s.check_daily end;
  v_hour_limit := case t.kind when 'CONNECT' then s.connect_hourly when 'MESSAGE' then s.message_hourly else null end;

  select count(*) into v_day_count from public.linkedin_tasks x
    where x.org_id = p_org_id and x.kind = t.kind and x.claimed_at is not null and x.claimed_at >= v_day_start and x.claimed_at <= p_now;
  if v_day_count >= v_day_limit then
    return jsonb_build_object('ok', false, 'reason', 'DAILY_LIMIT');
  end if;
  if t.kind = 'CONNECT' then
    select count(*) into v_week_count from public.linkedin_tasks x
      where x.org_id = p_org_id and x.kind = 'CONNECT' and x.claimed_at is not null and x.claimed_at > p_now - interval '7 days' and x.claimed_at <= p_now;
    if v_week_count >= s.connect_weekly then
      return jsonb_build_object('ok', false, 'reason', 'DAILY_LIMIT'); -- the weekly cap is reported as the larger daily one
    end if;
  end if;
  if v_hour_limit is not null then
    select count(*) into v_hour_count from public.linkedin_tasks x
      where x.org_id = p_org_id and x.kind = t.kind and x.claimed_at is not null and x.claimed_at > p_now - interval '60 minutes' and x.claimed_at <= p_now;
    if v_hour_count >= v_hour_limit then
      return jsonb_build_object('ok', false, 'reason', 'HOURLY_LIMIT');
    end if;
  end if;
  select max(x.claimed_at) into v_last from public.linkedin_tasks x where x.org_id = p_org_id and x.claimed_at is not null and x.claimed_at <= p_now;
  if v_last is not null and p_now < v_last + make_interval(mins => s.min_gap_minutes) then
    return jsonb_build_object('ok', false, 'reason', 'MIN_GAP');
  end if;

  if p_rehearse then
    update public.linkedin_tasks
      set state = 'CLAIMED', device_id = p_device_id, lease_expires_at = p_now + make_interval(secs => p_lease_seconds), rehearsed_at = p_now
      where id = t.id
      returning * into t;
  else
    update public.linkedin_tasks
      set state = 'CLAIMED', device_id = p_device_id, lease_expires_at = p_now + make_interval(secs => p_lease_seconds), claimed_at = p_now, attempts = t.attempts + 1, rehearsed_at = null
      where id = t.id
      returning * into t;
  end if;
  return jsonb_build_object('ok', true, 'task', to_jsonb(t));
end;
$$;

revoke all on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) to service_role;

-- ---------- 8. The pairing ----------
-- The one-time code is the credential of the pairing call. This function counts the wrong codes of the last 10 minutes (300 or more refuse everything, with the same answer as a wrong code: a code is
-- 40 bits and lives 10 minutes, so 300 guesses in a window stay far from a hit, while a low threshold would let a stranger lock every organization out), marks the
-- code used (it must be unused and not expired: one statement, so two calls cannot both use it) and creates the device with the hash of the token. Returns jsonb: {"ok": false} for a wrong, used,
-- expired or locked-out code (the caller cannot tell which), or {"ok": true, "device": {...}} without the token hash.
create or replace function public.companion_pair_device(
  p_code_hash text,
  p_token_hash text,
  p_label text,
  p_now timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_failures integer;
  v_pairing public.companion_pairings%rowtype;
  v_device public.companion_devices%rowtype;
begin
  delete from public.companion_pairing_failures where failed_at < p_now - interval '1 day';
  select count(*) into v_failures from public.companion_pairing_failures where failed_at > p_now - interval '10 minutes';
  if v_failures >= 300 then
    return jsonb_build_object('ok', false);
  end if;

  update public.companion_pairings
    set used_at = p_now
    where code_hash = p_code_hash and used_at is null and expires_at > p_now
    returning * into v_pairing;
  if not found then
    insert into public.companion_pairing_failures (failed_at) values (p_now);
    return jsonb_build_object('ok', false);
  end if;

  insert into public.companion_devices (org_id, label, token_hash, paired_by, created_at)
    values (v_pairing.org_id, p_label, p_token_hash, v_pairing.created_by, p_now)
    returning * into v_device;
  return jsonb_build_object(
    'ok', true,
    'device', jsonb_build_object(
      'id', v_device.id,
      'org_id', v_device.org_id,
      'label', v_device.label,
      'paired_by', v_device.paired_by,
      'created_at', v_device.created_at,
      'last_seen_at', v_device.last_seen_at,
      'revoked_at', v_device.revoked_at
    )
  );
end;
$$;

revoke all on function public.companion_pair_device(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.companion_pair_device(text, text, text, timestamptz) to service_role;
