-- CR-018 phase F3 (WS-BE-2): the guard of the `replies` table (written in the style of the WS-SEC guards: every server-enforced rule has a database refusal behind it). Contract: lib/contracts/replies.ts
-- (REPLY_STATES, REPLY_TRANSITIONS, REPLY_CLASSES, HAND_OVER_REASONS). NOT APPLIED: the coordinator applies it only after a dry run and the owner's separate yes. It sorts after
-- 20261217030000_be_cr018_replies.sql (the table). Every function reads its columns through to_jsonb(new) / to_jsonb(old), and the trigger sits behind to_regclass, so the file compiles when the table is
-- not there yet and re-running it attaches what is missing.
--
-- Principle (same as drafts, outreach_messages and the CR-016 tables, ERR-CO-025): THE SERVER READS AND WRITES, A SIGNED-IN USER DOES NEITHER (the table has RLS on and no policy). The service role bypasses
-- RLS and application code can have a bug, so the guard refuses what must never be stored, whoever writes (defence in depth).
--
-- What the guard refuses:
--   INSERT  a company, a contact (of that company) or an outreach record of ANOTHER organization or company, or one that does not exist; a row that is not NEW with no class, no class source, no reason, no
--           answer draft and no failed attempts; a row with no text.
--   UPDATE  a change of id, org_id, company_id, contact_id, text_hash, received_at or created_at (ever); a change of outreach_id (it may only become null: the foreign key does that when the record is deleted);
--           a retention time that moves back (it may be extended: a reply in a thread that is still active keeps its text longer); a text that is edited (it may only become null, by the retention job);
--           failed attempts that go down; a state move the contract does not allow (v_moves below is REPLY_TRANSITIONS, one 'FROM>TO' per edge; a test compares the two in both directions), so a CLOSED reply
--           never moves and no move skips a step the contract does not allow; a class or class source that changes once the reply has one (it is set once, on the move out of NEW); hand-over reasons that
--           change after the reply is answered, handed over or closed; an answer draft that is replaced, that is set on any move except to ANSWERED, or that belongs to another organization or company
--           (it may only become null: the foreign key does that when the draft is deleted).
-- NOT checked here (code only, lib/server/reply-service.ts, reply-store.ts, the answer step): which classes the system may answer, the stop rules, who may close a reply, the retention clock, the turn limit.
-- ASSUMPTIONS (coordinator, please check against 20261217030000): the table and columns named there exist; public.companies has id and org_id; public.outreach_contacts has id, org_id and company_id;
-- public.outreach_messages has id, org_id and company_id; public.drafts has id, org_id and company_id; the schema `private` exists (created by earlier migrations).
-- SECURITY DEFINER with a fixed empty search_path (scan rule S9), not callable by API roles, every refusal a check violation (23514) with a fixed sentence (no row value in it).
-- Idempotent: create or replace, drop trigger if exists.

create or replace function private.cr018_check_replies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_field text;
  v_from text;
  v_to text;
  -- REPLY_TRANSITIONS in lib/contracts/replies.ts: one 'FROM>TO' per edge.
  v_moves constant text[] := array[
    'NEW>CLASSIFIED', 'NEW>HANDED_OVER', 'NEW>CLOSED',
    'CLASSIFIED>ANSWERED', 'CLASSIFIED>HANDED_OVER', 'CLASSIFIED>CLOSED',
    'ANSWERED>HANDED_OVER', 'ANSWERED>CLOSED',
    'HANDED_OVER>CLOSED'
  ];
  -- Never change on an update, in any state.
  v_identity constant text[] := array['id', 'org_id', 'company_id', 'contact_id', 'text_hash', 'received_at', 'created_at'];
begin
  if tg_op = 'INSERT' then
    -- the company belongs to the row's organization
    if not exists (
      select 1 from public.companies c
      where c.id::text = v_row ->> 'company_id' and c.org_id::text = v_row ->> 'org_id'
    ) then
      raise exception 'a reply must belong to a company of its own organization' using errcode = '23514';
    end if;
    -- the contact belongs to the same organization and the same company
    if not exists (
      select 1 from public.outreach_contacts k
      where k.id::text = v_row ->> 'contact_id' and k.org_id::text = v_row ->> 'org_id' and k.company_id::text = v_row ->> 'company_id'
    ) then
      raise exception 'a reply must belong to a contact of its own organization and company' using errcode = '23514';
    end if;
    -- the message it follows (when it names one) belongs to the same organization and company
    if v_row ->> 'outreach_id' is not null and not exists (
      select 1 from public.outreach_messages m
      where m.id::text = v_row ->> 'outreach_id' and m.org_id::text = v_row ->> 'org_id' and m.company_id::text = v_row ->> 'company_id'
    ) then
      raise exception 'a reply must follow a message of its own organization and company' using errcode = '23514';
    end if;
    -- a reply starts as NEW: nothing decided yet
    if v_row ->> 'state' is distinct from 'NEW'
       or v_row ->> 'class' is not null
       or v_row ->> 'class_source' is not null
       or coalesce(jsonb_array_length(v_row -> 'hand_over'), 0) <> 0
       or v_row ->> 'answer_draft_id' is not null
       or coalesce((v_row ->> 'classify_attempts')::integer, 0) <> 0 then
      raise exception 'a reply starts as NEW with no class, no reason, no answer and no failed attempt' using errcode = '23514';
    end if;
    if v_row ->> 'text' is null then
      raise exception 'a new reply has its text' using errcode = '23514';
    end if;
    return new;
  end if;

  -- UPDATE
  foreach v_field in array v_identity loop
    if v_row -> v_field is distinct from v_old -> v_field then
      raise exception 'reply field % cannot be changed', v_field using errcode = '23514';
    end if;
  end loop;

  -- the message it follows never changes; it only becomes null when that record is deleted
  if v_row -> 'outreach_id' is distinct from v_old -> 'outreach_id' and v_row ->> 'outreach_id' is not null then
    raise exception 'reply field outreach_id cannot be changed' using errcode = '23514';
  end if;

  -- the retention time may be extended, never shortened
  if (v_row ->> 'expires_at')::timestamptz < (v_old ->> 'expires_at')::timestamptz then
    raise exception 'the retention time of a reply never moves back' using errcode = '23514';
  end if;

  -- the text is never edited; the retention job removes it (it only goes to null)
  if v_row -> 'text' is distinct from v_old -> 'text' and v_row ->> 'text' is not null then
    raise exception 'a reply text is never edited; only the retention job removes it' using errcode = '23514';
  end if;

  if coalesce((v_row ->> 'classify_attempts')::integer, 0) < coalesce((v_old ->> 'classify_attempts')::integer, 0) then
    raise exception 'the failed attempts of a reply never go down' using errcode = '23514';
  end if;

  v_from := v_old ->> 'state';
  v_to := v_row ->> 'state';
  if v_from is distinct from v_to and not ((v_from || '>' || v_to) = any (v_moves)) then
    raise exception 'that reply state move is not allowed' using errcode = '23514';
  end if;

  -- the class and its source are set once, on the move out of NEW
  if v_old ->> 'class' is not null
     and (v_row ->> 'class' is distinct from v_old ->> 'class' or v_row ->> 'class_source' is distinct from v_old ->> 'class_source') then
    raise exception 'a reply class never changes once it is set' using errcode = '23514';
  end if;

  -- the hand-over reasons are fixed once the reply is answered, handed over or closed
  if v_row -> 'hand_over' is distinct from v_old -> 'hand_over' and v_from not in ('NEW', 'CLASSIFIED') then
    raise exception 'the hand-over reasons are fixed once a reply is answered, handed over or closed' using errcode = '23514';
  end if;

  -- the answer draft: set once, only on the move to ANSWERED, a draft of the same organization and company; it only becomes null by the foreign key
  if v_row -> 'answer_draft_id' is distinct from v_old -> 'answer_draft_id' and v_row ->> 'answer_draft_id' is not null then
    if v_old ->> 'answer_draft_id' is not null then
      raise exception 'an answer draft is never replaced' using errcode = '23514';
    end if;
    if v_to is distinct from 'ANSWERED' or v_from is distinct from 'CLASSIFIED' then
      raise exception 'an answer draft is set only when a classified reply becomes ANSWERED' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.drafts d
      where d.id::text = v_row ->> 'answer_draft_id' and d.org_id::text = v_row ->> 'org_id' and d.company_id::text = v_row ->> 'company_id'
    ) then
      raise exception 'an answer draft must belong to its own organization and company' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.cr018_check_replies() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.replies') is not null then
    drop trigger if exists replies_cr018_guard on public.replies;
    create trigger replies_cr018_guard
      before insert or update on public.replies
      for each row execute function private.cr018_check_replies();
  end if;
end
$$;
