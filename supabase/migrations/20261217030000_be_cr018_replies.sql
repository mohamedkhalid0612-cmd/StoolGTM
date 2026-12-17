-- CR-018 phase F3 (WS-BE-2): the stored replies. One NEW table; nothing existing is changed. Contract: lib/contracts/replies.ts. Port and in-memory half: lib/server/reply-store.ts. Design: project-docs/cr018-kickoff.md.
-- NOT APPLIED: written by a worker; the coordinator applies it only after a dry run and the owner's separate yes. It sorts after every migration of phase F1 (20261216...) and after the F2 migrations of
-- WS-BE-1 (range 20261217010000 to 20261217029999), whose columns it does not use; its guard is in the next file, 20261217030100_be_cr018_replies_guard.sql (the guard reads `outreach_contacts`, `companies`,
-- `outreach_messages` and `drafts`, which exist from earlier migrations). Nothing existing is dropped, renamed or rewritten.
--
--   replies : one row per text a contact wrote back to us, read by the companion from the LinkedIn conversation. Stored once per contact and text: `unique (org_id, contact_id, text_hash)` is the real guard
--             against the same text being stored twice (`text_hash` is the SHA-256, 64 lower-case hex characters, of the trimmed, whitespace-collapsed text). The text itself is PERSONAL DATA: it is kept for
--             REPLY_RETENTION_DAYS (30) after the thread was last active, then the retention job sets `text` to null and keeps the class, the state and the times (counts stay true). `text` is never in an audit
--             row, a log line or an error text.
--   state   : NEW (stored, not classified), CLASSIFIED (has a class, waits for the system's next step), ANSWERED (an answer draft exists), HANDED_OVER (a person must act), CLOSED (nothing more to do).
--   class   : INTERESTED, QUESTION, NOT_NOW, NOT_INTERESTED, UNSUBSCRIBE, COMPLAINT, MEETING_CONFIRMED, OTHER (REPLY_CLASSES in the contract); null exactly while the state is NEW.
--   class_source : 'rule' (the code's rules decided: a stop, or no usable AI answer) or 'ai'; null exactly while `class` is null.
--   hand_over    : the fixed reasons a person must read it (HAND_OVER_REASONS in the contract); never text.
--   classify_attempts : how often the classification of a NEW reply was tried and did not finish (the read step stops at 3 and hands the reply over). Added to the port's row as an optional field.
--   outreach_id  : the outreach record (the delivered message) this reply follows; null when the contact had none recorded or the record is gone (on delete set null: the reply stays, as a count).
--   answer_draft_id : the draft (sequence 3) that answers this reply (phase F4); null until then, and again when that draft is deleted (on delete set null).
--
-- Row security: ON, NO policy, no privilege for anon, authenticated or public (deny by default). Every read and write is made by the server with the service role, filtered by the verified organization
-- id (ERR-CO-025). The service role has select, insert and update, not delete: a reply goes with its company, contact or organization (on delete cascade), never on its own.
-- NOT checked here (code only): who may read a reply (Reviewer and Admin), the HANDLED action, the retention clock. The guard (next file) refuses what must never be stored: another organization's company or
-- contact, a state move the contract does not allow, a class that changes, a text that is edited.
-- Idempotent: create table if not exists, create index if not exists, grants can be re-run.

create table if not exists public.replies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  contact_id uuid not null references public.outreach_contacts (id) on delete cascade,
  outreach_id uuid null references public.outreach_messages (id) on delete set null,
  text text null,
  text_hash text not null,
  received_at timestamptz not null,
  expires_at timestamptz not null,
  state text not null default 'NEW',
  class text null,
  class_source text null,
  hand_over text[] not null default '{}',
  answer_draft_id uuid null references public.drafts (id) on delete set null,
  classify_attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The same text of the same contact is stored once.
  constraint replies_contact_text_key unique (org_id, contact_id, text_hash),
  -- SHA-256 as 64 lower-case hex characters (the contract's rule for `text_hash`).
  constraint replies_text_hash_chk check (text_hash ~ '^[0-9a-f]{64}$'),
  -- LINKEDIN_REPLY_TEXT_MAX_CHARS in the contract; null once the retention time has passed.
  constraint replies_text_chk check (text is null or char_length(text) between 1 and 2000),
  constraint replies_expires_chk check (expires_at >= received_at),
  -- REPLY_STATES in the contract.
  constraint replies_state_chk check (state in ('NEW', 'CLASSIFIED', 'ANSWERED', 'HANDED_OVER', 'CLOSED')),
  -- REPLY_CLASSES in the contract.
  constraint replies_class_chk check (class is null or class in ('INTERESTED', 'QUESTION', 'NOT_NOW', 'NOT_INTERESTED', 'UNSUBSCRIBE', 'COMPLAINT', 'MEETING_CONFIRMED', 'OTHER')),
  constraint replies_class_source_chk check (class_source is null or class_source in ('rule', 'ai')),
  -- A reply has a class exactly when it has left NEW, and a class always says who decided it.
  constraint replies_class_pair_chk check ((class is null) = (class_source is null) and (state = 'NEW') = (class is null)),
  -- HAND_OVER_REASONS in the contract: fixed words, never text.
  constraint replies_hand_over_chk check (
    hand_over <@ array['PRICE_OR_CONTRACT', 'LEGAL_OR_PRIVACY', 'ARE_YOU_A_BOT', 'COMPLAINT', 'NOT_ENGLISH', 'UNCLEAR', 'AI_UNSURE', 'TURN_LIMIT', 'SPECIAL_REQUEST', 'NOT_ALLOWED', 'CANNOT_RECORD', 'ANSWERING_OFF']::text[]
    and cardinality(hand_over) <= 12
  ),
  -- Only a reply that has an answer in progress or done names a draft.
  constraint replies_answer_state_chk check (answer_draft_id is null or state in ('ANSWERED', 'HANDED_OVER', 'CLOSED')),
  constraint replies_attempts_chk check (classify_attempts between 0 and 10)
);

-- The screen lists one organization's replies, newest first, with a stable order (received_at, then id) so a page marker never skips or repeats a row.
create index if not exists replies_org_received_idx on public.replies (org_id, received_at desc, id desc);
-- The answer step and the classifier read one organization's replies in one state, oldest first; the bell and the filter "needs you" read the HANDED_OVER ones.
create index if not exists replies_org_state_idx on public.replies (org_id, state, received_at, id);
-- The retention job finds the texts whose time has passed, across organizations, in small batches.
create index if not exists replies_expires_idx on public.replies (expires_at, id) where text is not null;
-- The foreign keys cascade (company, contact) or set null (outreach record, answer draft) through these.
create index if not exists replies_company_idx on public.replies (company_id);
create index if not exists replies_contact_idx on public.replies (contact_id);
create index if not exists replies_outreach_idx on public.replies (outreach_id) where outreach_id is not null;
create index if not exists replies_answer_draft_idx on public.replies (answer_draft_id) where answer_draft_id is not null;

alter table public.replies enable row level security;

-- No policy on purpose: a user session reads and writes nothing here (deny by default). The service role bypasses RLS.
revoke all on public.replies from public, anon, authenticated, service_role;
grant select, insert, update on public.replies to service_role;

comment on table public.replies is 'CR-018 (WS-BE-2): one text a contact wrote back, read by the companion. PERSONAL DATA: `text` is kept for 30 days after the thread was last active, then set to null; it is never in an audit row, a log line or an error. Class, state and times stay. Server only (service role, filtered by organization); no user access.';
comment on column public.replies.text is 'CR-018 (WS-BE-2): the reply text. Personal data. Null once the retention time has passed (the retention job is the only thing that clears it).';
comment on column public.replies.text_hash is 'CR-018 (WS-BE-2): SHA-256 of the trimmed, whitespace-collapsed text, 64 lower-case hex characters. With the contact it makes a reply unique.';
comment on column public.replies.hand_over is 'CR-018 (WS-BE-2): the fixed reasons a person must read this reply (HAND_OVER_REASONS). Words only, never text.';
