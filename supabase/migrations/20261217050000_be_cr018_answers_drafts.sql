-- CR-018 phase F4 (WS-BE-3): answers to replies. Adds ONE column and widens three constraints. NOT APPLIED: the coordinator applies it only after a dry run and the owner's separate yes.
-- It sorts after the replies table (20261217030000_be_cr018_replies.sql, which this file REFERENCES: `drafts.reply_to_id` points at `replies (id)`), after the replies guard and after every earlier file
-- that touches `drafts` or `autopilot_decisions`. Contract: lib/contracts/replies.ts, lib/contracts/autopilot.ts, lib/contracts/draft.ts (`DraftSequence` is 1, 2 or 3). Design: project-docs/cr018-kickoff.md
-- "F2 to F4 design", phase F4. The guard rules for sequence 3 are in the NEXT file (20261217050100_sec_cr018_answers_draft_guard.sql). Idempotent: every statement can be run again.
--
-- An answer is a draft with `sequence = 3`. It follows no first message (`parent_draft_id` stays null) and answers ONE reply of the contact: `reply_to_id`.
--
--   drafts.reply_to_id      : the reply this answer is for. A foreign key with ON DELETE SET NULL (a reply is deleted only with its contact, company or organization; the answer keeps its own history).
--                             Because of that, the table check does NOT demand a reply for a sequence 3 row: the guard in the next file demands it when the row is INSERTED, and refuses every later change of it
--                             except the foreign key's own set-null. A draft of sequence 1 or 2 has none (the check says so).
--   drafts_reply_to_key     : a partial unique index: one answer per reply, whoever writes it and however often a pass runs. (unique (company_id, sequence, version) from CR-015 stays: the answers of a
--                             company are versions 1, 2, 3 ... of ITS sequence 3.)
--   drafts_sequence_chk     : 1, 2 or 3 (it was 1 or 2).
--   drafts_follow_up_chk    : sequence 1 has no parent and no reply; sequence 2 has a parent and no reply; sequence 3 has no parent.
--   autopilot_decisions     : `draft_kind` also accepts 'REPLY' (the gate's decision for an answer; it has no reader score, so `band` and `overall` stay null, which the table already allows), and the reasons
--                             check also accepts NO_BOOKING_LINK and REPLY_TURN_LIMIT (AUTOPILOT_HOLD_REASONS has thirteen words now).
--   edit_draft_version      : NOT replaced. It copies `sequence` and `parent_draft_id` only, so an edit of an answer would insert a sequence 3 row with no reply, which the guard refuses; the server refuses the
--                             edit of an answer first (lib/server/draft-service.ts). An answer is approved as it is, rejected, or the person writes to the contact themselves.
--
-- NOT checked here (code only: lib/domain/answer-rules.ts, lib/domain/draft-gate.ts, lib/server/reply-answer-service.ts, lib/server/draft-autopilot.ts): the answer rules A1 to A10, the gate, the daily and
-- monthly limits, the companion. The guard of the next file is the database's second line for the rules that must never be broken whoever writes.
-- ASSUMPTIONS (coordinator, please check): public.drafts has `sequence smallint`, `parent_draft_id`, and the constraints named below (20261215110000); public.replies exists with `id uuid primary key`
-- (20261217030000); public.autopilot_decisions has `draft_kind` and `reasons` with the constraints named below (20261216030000). Nothing here is granted: grants and row security of every table stay as they are.

-- ---------- 1. The column, the checks and the key ----------
alter table public.drafts add column if not exists reply_to_id uuid null references public.replies (id) on delete set null;

alter table public.drafts drop constraint if exists drafts_sequence_chk;
alter table public.drafts add constraint drafts_sequence_chk check (sequence in (1, 2, 3));
alter table public.drafts drop constraint if exists drafts_follow_up_chk;
alter table public.drafts add constraint drafts_follow_up_chk check (
  (sequence = 1 and parent_draft_id is null and reply_to_id is null)
  or (sequence = 2 and parent_draft_id is not null and reply_to_id is null)
  or (sequence = 3 and parent_draft_id is null)
);

create unique index if not exists drafts_reply_to_key on public.drafts (reply_to_id) where reply_to_id is not null;

comment on column public.drafts.reply_to_id is 'CR-018 phase F4 (WS-BE-3): for an answer to a reply (sequence 3), the reply it answers; null for a first message and a follow-up, and after the reply was deleted. One answer per reply (partial unique index). Set at insert only.';

-- ---------- 2. The decision table knows answers ----------
alter table public.autopilot_decisions drop constraint if exists autopilot_decisions_kind_chk;
alter table public.autopilot_decisions add constraint autopilot_decisions_kind_chk check (draft_kind in ('FIRST', 'FOLLOW_UP', 'REPLY'));

alter table public.autopilot_decisions drop constraint if exists autopilot_decisions_reasons_chk;
alter table public.autopilot_decisions add constraint autopilot_decisions_reasons_chk check (
  reasons <@ array['CHECKS_NOT_PASSED', 'SCORE_NOT_READY', 'BAND_TOO_LOW', 'COMPANY_NOT_ALLOWED', 'CONSENT_NEEDED', 'NO_CONTACT', 'CONTACT_NOT_ALLOWED', 'LIMIT_REACHED', 'COMPANION_NOT_READY', 'REWRITES_USED', 'RESEARCH_NEEDS_LOOK', 'NO_BOOKING_LINK', 'REPLY_TURN_LIMIT']::text[]
);

comment on column public.autopilot_decisions.draft_kind is 'CR-018: FIRST (a first message), FOLLOW_UP, or REPLY (phase F4: an answer to a reply; no reader score, so band and overall are null).';
