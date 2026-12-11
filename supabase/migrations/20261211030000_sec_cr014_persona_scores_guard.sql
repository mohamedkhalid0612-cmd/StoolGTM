-- WS-SEC CR-014 (1/1): draft_persona_scores. Deny-by-default grants and the guard trigger (project-docs/cr014-persona-scoring.md sections 6 and 8: PS-AC11, PS-AC12, PS-AC15, PS-AC16).
-- NOT APPLIED by WS-SEC: the coordinator applies it after the owner's separate yes (dry run first). It sorts after the WS-BE migration 20261211010000_be_cr014_draft_persona_scores.sql
-- that creates the table, and it reads every column through to_jsonb(new) / to_jsonb(old), so it also compiles when the table is not there yet (the function is created,
-- the grants and the trigger sit behind to_regclass, and re-running this file attaches them later).
--
-- Principle (same as drafts, ERR-CO-025 and ruling 18a): THE SERVER READS AND WRITES, A SIGNED-IN USER DOES NEITHER. A persona scoring holds what AI "readers" said about a
-- draft: an AI hypothesis, advisory only, never a gate. Every read goes through the server routes (roles applied, organization id from the verified session). The table is
-- deny-by-default for `anon` and `authenticated`: row level security is on, there is NO policy of any kind, and no table privilege is granted to either role or to PUBLIC.
-- The service role bypasses RLS and application code can have a bug, so the guard trigger below refuses what must never be stored, whoever writes (defence in depth).
--
-- What the guard refuses (each rule has a test in tests/security/cr014-sql-guard.test.ts, and a live test in tests/security/rls-cr014.test.ts):
--   INSERT  a row that does not start as PENDING with no result, no failure and no scored time;
--           an attempt number outside 1 to 3 (PERSONA_SCORE_MAX_PER_VERSION: a version is scored at most three times);
--           a draft that does not exist, a draft of ANOTHER organization than the row's org_id, a draft_version that is not the draft's own version (a scoring belongs to ONE version, P6);
--           a draft that is not in DRAFT_READY, EDITED or APPROVED (P8: a high score never rescues an invalid draft; NEEDS_RESOLUTION, REJECTED, VOIDED and the rest are never scored);
--           a draft that has a newer version (only the newest version is scored: the old version keeps the score it had);
--           a requester who is not an active member of the row's organization.
--   UPDATE  a change of id, org_id, draft_id, draft_version, attempt, automatic or created_at (ever); a change of requested_by once it is set;
--           a state move other than PENDING to READY or PENDING to FAILED (a READY or FAILED row is FINAL);
--           ANY change to a READY or FAILED row (result, scored_at, prompt_version and every other column are frozen, a superset of the brief's list).
--   BOTH    result present, and shaped like PersonaScoreResult (an object with five personas, a band and whole-number overall and lowest from 0 to 100), exactly when the state is READY;
--           failure present (not blank) exactly when the state is FAILED; PENDING holds neither.
--   DELETE  refused while the draft and the organization still exist and the delete is not part of a cascade. A scoring can only disappear WITH its draft or its organization (a cascade:
--           the 12 month retention job, deleting an organization, test cleanup): deleting a row by hand would reset the three-scorings-per-version limit, which is counted from the rows.
-- NOT checked here (code only, lib/server/persona-service.ts): that the numbers in result were COMPUTED by computePersonaResult from the ratings (SQL checks the shape and the
-- ranges, not the arithmetic and not the band thresholds, which live in one place in lib/contracts/persona-score.ts); the role of the caller; the rate limit beyond the
-- hard cap above; that the failure text is a plain reason; the wording of the persona comments.
-- ASSUMPTIONS (coordinator, please check against the WS-BE migration): public.draft_persona_scores has id, org_id, draft_id, draft_version, attempt, state, result, failure,
-- prompt_version, requested_by, automatic, task_id, created_at, scored_at and unique (draft_id, attempt); draft_id and org_id reference drafts and organizations WITH
-- ON DELETE CASCADE (without it, deleting a draft or an organization that has a scoring fails); the service inserts a row as PENDING FIRST (this reserves the attempt before
-- the AI is asked) and only then moves it to READY or FAILED.
-- SECURITY DEFINER with a fixed search_path (scan rule S9). Idempotent: grants can be re-run, create or replace, drop trigger if exists.

-- ---------- 1. Grants: no signed-in read, no signed-in write; the server does both ----------
do $$
begin
  if to_regclass('public.draft_persona_scores') is not null then
    alter table public.draft_persona_scores enable row level security;   -- stated again so this file stands alone
    revoke all on public.draft_persona_scores from public;
    revoke all on public.draft_persona_scores from anon;
    revoke all on public.draft_persona_scores from authenticated;
    revoke all on public.draft_persona_scores from service_role;
    grant select, insert, update, delete on public.draft_persona_scores to service_role;
    comment on table public.draft_persona_scores is 'CR-014 (WS-SEC): deny-by-default for every signed-in user (RLS on, no policy, no table privilege for anon, authenticated or public); every read and write is server-side (service role, organization id from the verified session). Guard trigger private.cr014_check_persona_scores() keeps the state machine, the final rows, the binding to one draft version of the same organization and the three-scorings limit.';
  end if;
end
$$;

-- ---------- 2. Guard trigger ----------
create or replace function private.cr014_check_persona_scores()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_old jsonb;
  v_draft jsonb;
  v_state text;
  v_old_state text;
  v_field text;
  v_attempt integer;
  v_number text;
  -- The only moves: one 'FROM>TO' per edge. A READY or a FAILED row is final.
  v_moves constant text[] := array['PENDING>READY', 'PENDING>FAILED'];
  v_states constant text[] := array['PENDING', 'READY', 'FAILED'];
  -- PERSONA_SCOREABLE_STATES in lib/contracts/persona-score.ts (P8).
  v_scoreable constant text[] := array['DRAFT_READY', 'EDITED', 'APPROVED'];
  v_bands constant text[] := array['HIGH', 'MEDIUM', 'LOW'];
  -- PERSONA_SCORE_MAX_PER_VERSION and PERSONA_COUNT in lib/contracts/persona-score.ts.
  v_max_attempt constant integer := 3;
  v_persona_count constant integer := 5;
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'draft_id', 'draft_version', 'attempt', 'automatic', 'created_at'];
begin
  -- DELETE: only as a cascade. Two independent signs of one: the draft or the organization is already gone, or this delete runs inside the foreign key's own trigger
  -- (pg_trigger_depth() is 2 or more; a delete sent by a caller is depth 1).
  if tg_op = 'DELETE' then
    v_old := to_jsonb(old);
    if pg_trigger_depth() <= 1
       and exists (select 1 from public.drafts d where d.id = (v_old ->> 'draft_id')::uuid)
       and exists (select 1 from public.organizations o where o.id = (v_old ->> 'org_id')::uuid) then
      raise exception 'a persona scoring cannot be deleted while its draft exists' using errcode = '23514';
    end if;
    return old;
  end if;

  v_row := to_jsonb(new);
  v_state := v_row ->> 'state';
  if v_state is null or not (v_state = any (v_states)) then
    raise exception 'a persona scoring needs the state PENDING, READY or FAILED' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    if v_state <> 'PENDING' then
      raise exception 'a persona scoring starts as PENDING' using errcode = '23514';
    end if;
    v_attempt := (v_row ->> 'attempt')::integer;
    if v_attempt is null or v_attempt < 1 or v_attempt > v_max_attempt then
      raise exception 'the attempt number must be from 1 to %', v_max_attempt using errcode = '23514';
    end if;

    -- the scoring belongs to ONE version of ONE draft of the SAME organization
    select to_jsonb(d) into v_draft from public.drafts d where d.id = (v_row ->> 'draft_id')::uuid;
    if v_draft is null then
      raise exception 'a persona scoring must belong to an existing draft' using errcode = '23514';
    end if;
    if v_draft ->> 'org_id' is distinct from v_row ->> 'org_id' then
      raise exception 'a persona scoring must belong to a draft of its own organization' using errcode = '23514';
    end if;
    if v_draft ->> 'version' is distinct from v_row ->> 'draft_version' then
      raise exception 'a persona scoring must carry the version of its draft' using errcode = '23514';
    end if;
    -- a high score never rescues an invalid draft (P8), and only the newest version is scored (PS-AC9)
    if v_draft ->> 'state' is null or not ((v_draft ->> 'state') = any (v_scoreable)) then
      raise exception 'only a draft that passed its checks and is still open can be scored' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.drafts n
      where n.company_id = (v_draft ->> 'company_id')::uuid and n.version > (v_draft ->> 'version')::integer
    ) then
      raise exception 'only the newest version of a draft can be scored' using errcode = '23514';
    end if;
    if v_row ->> 'requested_by' is not null and not exists (
      select 1 from public.memberships m
      where m.org_id = (v_row ->> 'org_id')::uuid and m.user_id = (v_row ->> 'requested_by')::uuid and m.status = 'active'
    ) then
      raise exception 'the person who asked for a scoring must be an active member of its organization' using errcode = '23514';
    end if;
  else
    v_old := to_jsonb(old);
    v_old_state := v_old ->> 'state';
    foreach v_field in array v_identity loop
      if v_row -> v_field is distinct from v_old -> v_field then
        raise exception 'persona scoring field % cannot be changed', v_field using errcode = '23514';
      end if;
    end loop;
    if v_old ->> 'requested_by' is not null and v_row -> 'requested_by' is distinct from v_old -> 'requested_by' then
      raise exception 'persona scoring field requested_by cannot be changed' using errcode = '23514';
    end if;
    -- the state machine: PENDING to READY or FAILED, nothing else
    if v_state is distinct from v_old_state and not ((v_old_state || '>' || v_state) = any (v_moves)) then
      raise exception 'illegal persona scoring state move from % to %', v_old_state, v_state using errcode = '23514';
    end if;
    -- a READY or FAILED row is final: no column changes at all
    if v_old_state = any (array['READY', 'FAILED']) and v_row is distinct from v_old then
      raise exception 'a finished persona scoring cannot change' using errcode = '23514';
    end if;
  end if;

  -- result and failure agree with the state (insert and update)
  if v_state = 'PENDING' then
    if v_row ->> 'result' is not null or v_row ->> 'failure' is not null or v_row ->> 'scored_at' is not null then
      raise exception 'a pending persona scoring has no result, no failure and no scored time' using errcode = '23514';
    end if;
  elsif v_state = 'READY' then
    if v_row ->> 'failure' is not null then
      raise exception 'a ready persona scoring has no failure' using errcode = '23514';
    end if;
    if jsonb_typeof(v_row -> 'result') is distinct from 'object' then
      raise exception 'a ready persona scoring needs a result' using errcode = '23514';
    end if;
    if jsonb_typeof(v_row -> 'result' -> 'personas') is distinct from 'array' then
      raise exception 'a persona result lists its readers' using errcode = '23514';
    end if;
    if jsonb_array_length(v_row -> 'result' -> 'personas') <> v_persona_count then
      raise exception 'a persona result has exactly % readers', v_persona_count using errcode = '23514';
    end if;
    if v_row -> 'result' ->> 'band' is null or not ((v_row -> 'result' ->> 'band') = any (v_bands)) then
      raise exception 'a persona result has a band of HIGH, MEDIUM or LOW' using errcode = '23514';
    end if;
    foreach v_field in array array['overall', 'lowest'] loop
      if jsonb_typeof(v_row -> 'result' -> v_field) is distinct from 'number' then
        raise exception 'persona result field % must be a number', v_field using errcode = '23514';
      end if;
      v_number := v_row -> 'result' ->> v_field;
      if v_number !~ '^(0|[1-9][0-9]?|100)$' then
        raise exception 'persona result field % must be a whole number from 0 to 100', v_field using errcode = '23514';
      end if;
    end loop;
  else
    -- FAILED
    if v_row ->> 'result' is not null then
      raise exception 'a failed persona scoring has no result' using errcode = '23514';
    end if;
    if length(btrim(coalesce(v_row ->> 'failure', ''))) < 1 then
      raise exception 'a failed persona scoring records a plain reason' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.cr014_check_persona_scores() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.draft_persona_scores') is not null then
    drop trigger if exists draft_persona_scores_guard on public.draft_persona_scores;
    create trigger draft_persona_scores_guard
      before insert or update or delete on public.draft_persona_scores
      for each row execute function private.cr014_check_persona_scores();
  end if;
end
$$;
