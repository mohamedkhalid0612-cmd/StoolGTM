-- CR-014 persona scoring of a drafted message (WS-BE). One NEW table; nothing existing is changed.
-- Contract: lib/contracts/persona-score.ts. Design: project-docs/cr014-persona-scoring.md (decision P-42, approved 2026-12-11).
--
--   draft_persona_scores : one row per scoring ATTEMPT of ONE draft version (a draft row is one version, so draft_id already pins the version;
--                          draft_version repeats it so a row is readable on its own). At most 3 attempts per draft (1 automatic and 2 asked for by a
--                          person, PERSONA_SCORE_MAX_PER_VERSION). `unique (draft_id, attempt)` is the real guard against two requests that start at the
--                          same moment: the second insert is refused by the database and the server answers a plain 409, never a 500; the check
--                          `attempt between 1 and 3` makes a fourth attempt impossible even if application code has a bug.
--   state                : PENDING (waiting for the AI), READY (result stored) or FAILED (failure holds a plain sentence; the draft is unaffected).
--   result               : the PersonaScoreResult of the contract (five readers, ratings, comments, and the numbers COMPUTED BY CODE). Null until READY.
--   failure              : one plain sentence, never any text of the AI's answer.
--   prompt_version       : which prompt asked the AI (persona-v1 ...), so an old score can be traced.
--   requested_by         : the person who asked (null for an automatic scoring). Never sent to the browser.
--   automatic            : true for the scoring that starts by itself when a draft version becomes ready.
--   task_id              : the development file-queue task of this attempt (AI_PROVIDER=claude-code); null otherwise.
--
-- A score is ADVISORY: no trigger, function or policy here touches `drafts`. Scoring never changes a draft state or any other column of drafts.
-- Row security: ON, NO policy, NO grant to anon or authenticated (deny by default). Every read and every write is made by the server with the service
-- role, filtered by the verified organization id, exactly like `drafts` (m5-kickoff.md decision 18a, ERR-CO-025). WS-SEC adds the guard trigger (a READY
-- result is immutable, the draft belongs to the same organization, the requester is an active member) in 20261211030000_sec_cr014_persona_scores_guard.sql,
-- which uses exactly the column names below.
-- `audit_events.action` is plain text (no check, no enum), so the three new actions PERSONA_SCORE_REQUESTED, PERSONA_SCORE_READY and PERSONA_SCORE_FAILED
-- need no change there. Their details hold ids, the draft version, the attempt, the automatic flag, the band and the overall number only.
-- Not applied by WS-BE: the coordinator applies it only after the owner's separate yes (dry run first).

create table if not exists public.draft_persona_scores (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  draft_id uuid not null references public.drafts (id) on delete cascade,
  draft_version integer not null check (draft_version >= 1),
  attempt integer not null check (attempt between 1 and 3),
  state text not null check (state in ('PENDING', 'READY', 'FAILED')),
  result jsonb null,
  failure text null,
  prompt_version text not null,
  requested_by uuid null references auth.users (id) on delete set null,
  automatic boolean not null default false,
  task_id uuid null,
  created_at timestamptz not null default now(),
  scored_at timestamptz null,
  unique (draft_id, attempt),
  -- A READY score always has its result (the contract's PersonaScoreView refuses a READY view without one).
  constraint draft_persona_scores_ready_has_result_chk check (state <> 'READY' or result is not null),
  constraint draft_persona_scores_result_object_chk check (result is null or jsonb_typeof(result) = 'object')
);

-- The queue and the approval view read the attempts of a few drafts of one organization; unique (draft_id, attempt) already serves one draft's attempts.
create index if not exists draft_persona_scores_org_draft_idx on public.draft_persona_scores (org_id, draft_id);
-- GET /api/drafts/persona-scores/[taskId] finds the attempt a development-queue task belongs to.
create index if not exists draft_persona_scores_task_idx on public.draft_persona_scores (task_id) where task_id is not null;

alter table public.draft_persona_scores enable row level security;

-- No policy on purpose: a user session reads and writes nothing here (deny by default). The service role bypasses RLS.
revoke all on public.draft_persona_scores from anon, authenticated;
grant select, insert, update on public.draft_persona_scores to service_role;

comment on table public.draft_persona_scores is 'CR-014 (WS-BE): one scoring attempt of one draft version by five AI "likely reader" personas. ADVISORY: never changes a draft. Server only (service role, filtered by organization); no user access.';
comment on column public.draft_persona_scores.result is 'CR-014: PersonaScoreResult. Every number in it was computed by code (computePersonaResult); the AI supplies profiles, ratings and comments only. Company level: job titles only, no named person, no contact data.';
comment on column public.draft_persona_scores.requested_by is 'CR-014 (WS-BE): who asked for this scoring; null when it started automatically. Never sent to the browser.';
