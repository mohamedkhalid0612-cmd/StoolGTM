-- CR-018 phase F3 (WS-BE-2), review fix 4: the retention job removes the HASH of a reply with its text. NOT APPLIED: the coordinator applies it only after a dry run and the owner's separate yes. It sorts
-- after every migration of phases F3 and F4 (20261217030000 to 20261217050100, which are applied and are NEVER edited). Contract: lib/contracts/replies.ts; port: lib/server/reply-store.ts
-- (`purgeExpiredReplies` sets `text` and `text_hash` to null; the in-memory half does the same).
--
-- Why: `replies.text_hash` is the SHA-256 of a reply's text. A short text ("yes", "ok", "stop", "not now") can be found again from its hash by trying the likely words, so keeping the hash after the text
-- is removed keeps the personal data in disguise. The retention job (30 days after the thread was last active) now clears both.
--
-- What it changes (four things, nothing else):
--   1. `replies.text_hash` may be null (it was `not null`).
--   2. `replies_text_hash_chk` accepts null or 64 lower-case hex characters (it accepted only the hex); a NEW check `replies_hash_needs_text_chk` says the hash may be null ONLY when the text is null, so a live
--      reply always has its hash and the unique key `replies_contact_text_key (org_id, contact_id, text_hash)` keeps stopping a duplicate text (null values never collide in a unique key).
--   3. The guard `private.cr018_check_replies()` is replaced by the same function as in 20261217030100_be_cr018_replies_guard.sql with ONE difference: `text_hash` is no longer in the never-changes list;
--      instead it may only become null, and only when the row's text is null too (`reply field text_hash cannot be changed` otherwise). Everything the guard refused before is still refused.
--   4. Old rows: a reply whose text was removed before this migration still has its hash; the statement at the end clears it (idempotent; the new guard allows exactly that).
-- Consequence the code accepts: once a purged reply's hash is gone, the same text read again from the conversation would not be recognised as stored. The companion only returns messages after our last one
-- and a contact that has written is not read again, so this is a rare, harmless double (the reply is classified again, no more).
-- SECURITY DEFINER with a fixed empty search_path (scan rule S9), not callable by API roles, every refusal a check violation (23514) with a fixed sentence (no row value in it).
-- Idempotent: alter column drop not null, drop constraint if exists then add, create or replace, drop trigger if exists, an update that finds nothing the second time.

-- ---------- 1. The column and its checks ----------
alter table public.replies alter column text_hash drop not null;

alter table public.replies drop constraint if exists replies_text_hash_chk;
alter table public.replies add constraint replies_text_hash_chk check (text_hash is null or text_hash ~ '^[0-9a-f]{64}$');

alter table public.replies drop constraint if exists replies_hash_needs_text_chk;
alter table public.replies add constraint replies_hash_needs_text_chk check (text_hash is not null or text is null);

comment on column public.replies.text_hash is 'CR-018 (WS-BE-2): SHA-256 of the trimmed, whitespace-collapsed text, 64 lower-case hex characters. With the contact it makes a reply unique. Null once the text is removed (the retention job clears both, so a short text cannot be guessed back from its hash).';

-- ---------- 2. The guard: the hash may only go to null, with the text ----------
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
  v_identity constant text[] := array['id', 'org_id', 'company_id', 'contact_id', 'received_at', 'created_at'];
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

  -- the hash never changes, except that it goes to null together with the text (the retention job): a short text ("yes", "ok") could be guessed back from its hash
  if v_row -> 'text_hash' is distinct from v_old -> 'text_hash'
     and (v_row ->> 'text_hash' is not null or v_row ->> 'text' is not null) then
    raise exception 'reply field text_hash cannot be changed' using errcode = '23514';
  end if;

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

-- ---------- 3. Old rows: a text removed before this migration still has its hash ----------
update public.replies set text_hash = null where text is null and text_hash is not null;
