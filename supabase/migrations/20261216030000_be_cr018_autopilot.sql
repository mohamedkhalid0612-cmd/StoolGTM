-- CR-018 phase F1 (WS-BE): the Autopilot, server side. Three NEW tables and one function. Contract: lib/contracts/autopilot.ts. Design: project-docs/cr018-kickoff.md.
-- NOT APPLIED: the coordinator applies it only after a dry run and the owner's separate yes. It sorts after 20261216010000_sec_cr016_bell_guard.sql and BEFORE this phase's guard
-- 20261216040000_sec_cr018_draft_autopilot_guard.sql (the guard reads `autopilot_settings`, so this file goes first). Nothing existing is dropped, renamed or rewritten.
--
--   autopilot_settings  : one row per organization (the primary key is org_id): the switch (OFF by default), the lowest reader-score band that may be released, the daily limits, the follow-up delay, the
--                         pause (and who or what paused: a person, or a safety stop), and two bookkeeping times for the tick (`last_tick_at`, `tick_lease_until`: a lease taken by compare-and-set so two
--                         servers never run one organization's tick at the same moment) and the token of the tick that holds the lease (`tick_lease_owner`). No row means the defaults, switched OFF (the server says so).
--   autopilot_decisions : the gate's decision for ONE draft version (the primary key is draft_id): RELEASED (the system approved it) or HELD (it waits for a person), the reasons as fixed words, the band and
--                         the overall number the gate saw, the kind (FIRST or FOLLOW_UP) and when. A draft is decided at most once; a HELD one stays on the held list until a person acts on it.
--                         NO message text, no subject, no contact name or link, no reader comment: words of the contract's list, a band and a number.
--   autopilot_counters  : one row per organization, calendar day and metric: how many companies the Autopilot started, drafts it wrote, and so on that day. The day is the calendar day in the
--                         organization's LinkedIn time zone (the server computes it). Used for the daily limits and for the "Today" numbers.
--   autopilot_take(...) : ONE atomic step that adds one to a counter and says yes only when the new number is within the limit. Two ticks that ask at the same moment can never both pass the last place.
--
-- Row security: ON for every table, NO policy, no privilege for anon, authenticated or public (deny by default). Every read and write is made by the server with the service role, filtered by the verified
-- organization id (ERR-CO-025). The function is executable by the service role only.
-- NOT checked here (code only: lib/server/autopilot-*.ts, lib/domain/draft-gate.ts): who may change the settings (Admin), that turning the Autopilot on needs the confirmation phrase, the gate itself, the
-- time zone of the day. The numbers are table constraints below (the same ranges as lib/contracts/autopilot.ts).
-- ASSUMPTIONS (coordinator, please check): public.organizations, public.drafts and auth.users exist; the schema `private` exists. A decision is deleted WITH its draft (on delete cascade), counters and
-- settings with their organization. The product never deletes a draft on its own; the retention job and the company/organization cascades do.
-- Idempotent: create table if not exists, create or replace, grants can be re-run.

-- ---------- 1. Settings ----------
create table if not exists public.autopilot_settings (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  enabled boolean not null default false,
  -- AUTOPILOT_MIN_BANDS in the contract: the lowest band that may be released. The default is the stricter one.
  min_band text not null default 'HIGH',
  discovery_runs_per_day integer not null default 1,
  companies_per_day integer not null default 3,
  follow_up_after_days integer not null default 5,
  paused boolean not null default false,
  -- MANUAL: an Admin paused it. SAFETY: the system stopped it (a safety rule fired). Null while it is not paused.
  pause_reason text null,
  paused_at timestamptz null,
  updated_by uuid null references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  last_tick_at timestamptz null,
  tick_lease_until timestamptz null,
  -- The token of the tick that holds the lease (a random id the tick makes). Only that tick may renew or release it, so a tick whose lease ran out and was taken over never frees the new one's.
  tick_lease_owner uuid null,
  constraint autopilot_settings_min_band_chk check (min_band in ('HIGH', 'MEDIUM')),
  -- AUTOPILOT_LIMIT_CEILINGS and AUTOPILOT_FOLLOW_UP_DAYS in the contract.
  constraint autopilot_settings_discovery_chk check (discovery_runs_per_day between 0 and 5),
  constraint autopilot_settings_companies_chk check (companies_per_day between 0 and 25),
  constraint autopilot_settings_follow_up_chk check (follow_up_after_days between 2 and 30),
  constraint autopilot_settings_pause_reason_chk check (pause_reason is null or pause_reason in ('MANUAL', 'SAFETY')),
  -- The pause and its reason go together.
  constraint autopilot_settings_pause_pair_chk check (paused = (pause_reason is not null) and paused = (paused_at is not null))
);

-- ---------- 2. Decisions ----------
create table if not exists public.autopilot_decisions (
  draft_id uuid primary key references public.drafts (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  decision text not null,
  -- AUTOPILOT_HOLD_REASONS in the contract: fixed words, never text. A released draft has none.
  reasons text[] not null default '{}',
  band text null,
  overall integer null,
  draft_kind text not null default 'FIRST',
  decided_at timestamptz not null default now(),
  -- When the draft was first held (the held list shows the oldest first); null for a released draft.
  first_held_at timestamptz null,
  constraint autopilot_decisions_decision_chk check (decision in ('RELEASED', 'HELD')),
  constraint autopilot_decisions_kind_chk check (draft_kind in ('FIRST', 'FOLLOW_UP')),
  constraint autopilot_decisions_band_chk check (band is null or band in ('HIGH', 'MEDIUM', 'LOW')),
  constraint autopilot_decisions_overall_chk check (overall is null or overall between 0 and 100),
  constraint autopilot_decisions_reasons_chk check (
    reasons <@ array['CHECKS_NOT_PASSED', 'SCORE_NOT_READY', 'BAND_TOO_LOW', 'COMPANY_NOT_ALLOWED', 'CONSENT_NEEDED', 'NO_CONTACT', 'CONTACT_NOT_ALLOWED', 'LIMIT_REACHED', 'COMPANION_NOT_READY', 'REWRITES_USED', 'RESEARCH_NEEDS_LOOK']::text[]
  ),
  -- A released draft has no reason; a held one has at least one and a first-held time.
  constraint autopilot_decisions_pair_chk check (
    (decision = 'RELEASED' and cardinality(reasons) = 0 and first_held_at is null)
    or (decision = 'HELD' and cardinality(reasons) >= 1 and first_held_at is not null)
  )
);

-- The held list reads one organization's held drafts, oldest first.
create index if not exists autopilot_decisions_org_held_idx on public.autopilot_decisions (org_id, first_held_at, draft_id) where decision = 'HELD';
create index if not exists autopilot_decisions_org_decided_idx on public.autopilot_decisions (org_id, decided_at);

-- ---------- 3. Counters ----------
create table if not exists public.autopilot_counters (
  org_id uuid not null references public.organizations (id) on delete cascade,
  day date not null,
  -- AutopilotDayNumbers in the contract.
  metric text not null,
  count integer not null default 0,
  constraint autopilot_counters_pkey primary key (org_id, day, metric),
  constraint autopilot_counters_metric_chk check (metric in ('discovery_runs', 'companies_started', 'drafts_written', 'released', 'held', 'queued', 'follow_ups_requested')),
  constraint autopilot_counters_count_chk check (count >= 0)
);

-- ---------- 4. The atomic take ----------
-- Adds one to (org, day, metric) and returns true only when the new number is within `p_limit`. The insert-or-update is ONE statement, so two callers at the same moment are counted one after the other:
-- the second one sees the first one's number and is refused at the limit. A limit of 0 (or less) never passes and writes nothing. SECURITY INVOKER: it runs with the caller's rights, which only the
-- service role has (execute is granted to it alone below). Fixed empty search_path (scan rule S9).
create or replace function public.autopilot_take(p_org uuid, p_day date, p_metric text, p_limit integer)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_limit is null or p_limit <= 0 then
    return false;
  end if;
  insert into public.autopilot_counters as c (org_id, day, metric, count)
  values (p_org, p_day, p_metric, 1)
  on conflict (org_id, day, metric) do update set count = c.count + 1 where c.count < p_limit
  returning c.count into v_count;
  -- the update was skipped by its where clause: the limit is reached, nothing changed
  return v_count is not null;
end;
$$;

-- ---------- 5. Row security and grants ----------
alter table public.autopilot_settings enable row level security;
alter table public.autopilot_decisions enable row level security;
alter table public.autopilot_counters enable row level security;

-- No policy on purpose: a user session reads and writes nothing here (deny by default). The service role bypasses RLS.
revoke all on public.autopilot_settings from public, anon, authenticated, service_role;
revoke all on public.autopilot_decisions from public, anon, authenticated, service_role;
revoke all on public.autopilot_counters from public, anon, authenticated, service_role;
grant select, insert, update on public.autopilot_settings to service_role;
grant select, insert, update on public.autopilot_decisions to service_role;
grant select, insert, update on public.autopilot_counters to service_role;

revoke all on function public.autopilot_take(uuid, date, text, integer) from public, anon, authenticated;
grant execute on function public.autopilot_take(uuid, date, text, integer) to service_role;

comment on table public.autopilot_settings is 'CR-018 (WS-BE): the Autopilot switch (off by default), the lowest band, the daily limits, the follow-up delay, the pause and its reason, and the tick lease, one row per organization. No row means the defaults, switched off. Server only; no user access.';
comment on table public.autopilot_decisions is 'CR-018 (WS-BE): the gate''s decision for one draft version (RELEASED or HELD) with fixed-word reasons, the band and the overall number. No message text, subject, contact name or link. Server only; no user access.';
comment on table public.autopilot_counters is 'CR-018 (WS-BE): per organization, calendar day and metric, how much the Autopilot did. Used for the daily limits and the Today numbers. Server only; no user access.';
comment on function public.autopilot_take(uuid, date, text, integer) is 'CR-018 (WS-BE): atomically adds one to a daily counter and returns true only when the new number is within the limit. Service role only.';
