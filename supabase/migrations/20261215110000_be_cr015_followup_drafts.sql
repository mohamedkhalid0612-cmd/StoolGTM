-- CR-015 phase D (WS-BE): the AI-written follow-up message. Adds two columns, a check, an index and a new unique key to the existing `drafts` table, and replaces the function `edit_draft_version`
-- (kickoff decisions 11 to 13 and "Phase D design" D1 and D2; contract lib/contracts/followup.ts and lib/contracts/draft.ts).
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after phase C's 20261215090000_sec_cr015_campaigns_guard.sql and before the phase D guard
-- 20261215130000_sec_cr015_followup_guard.sql. It is idempotent: every statement can be run again.
--
-- A follow-up is a draft with `sequence = 2` whose `parent_draft_id` is the first message's draft (sequence 1). Both chains (first message, follow-up) live in this one table, each with its own
-- version numbers 1, 2, 3 ... : "the newest version" means the newest of the SAME company AND sequence everywhere. Nothing is dropped, renamed or rewritten: every existing row is a first message
-- (sequence 1, no parent) by the default, so first-message behaviour is unchanged.
--
--   sequence         : 1 (first message, the default) or 2 (follow-up). There is no sequence 3 in this version. A smallint with a check, not an enum, so a later sequence is one check away.
--   parent_draft_id  : the first message this follow-up follows. A foreign key WITHOUT cascade: a first message that has a follow-up cannot be deleted on its own (deleting the whole company or
--                      organization still works, the cascade removes both rows in one statement, and the retention job must delete the follow-up first or in the same statement).
--   drafts_follow_up_chk : a first message has no parent and a follow-up has one.
--   unique (company_id, sequence, version) replaces unique (company_id, version): the same version number may now exist once per sequence. The old key is dropped AFTER the new one exists.
--   edit_draft_version : the same function (same signature, security invoker, fixed search_path, execute for the service role only), now choosing "the newest version" per sequence and copying
--                      `sequence` and `parent_draft_id` into the edited version, so an edit of a follow-up stays a follow-up of the same first message.
--
-- NOT checked here (code only: lib/domain/followup.ts, lib/server/followup-service.ts, lib/server/draft-service.ts): that the first message was sent, has no reply, meeting or bounce, belongs to
-- the same company, and that its company is not blocked. The guard of the next file refuses a follow-up whose first message is not EXPORTED, was not marked as sent, or has such an outcome (a
-- second line); the checks in this file are only the shape of the two columns and the version keys.
-- ASSUMPTIONS (coordinator, please check): public.drafts has id uuid primary key, org_id, company_id, version integer and the table constraint `unique (company_id, version)` created in
-- 20261123000100_be_m0_schema_draft.sql with its default name `drafts_company_id_version_key`; the columns added by 20261210010000_be_m5_drafts_columns.sql exist. `public.edit_draft_version`
-- is called only by the server with the service role (its grants are stated again below).

-- ---------- 1. The two columns and the check ----------
alter table public.drafts add column if not exists sequence smallint not null default 1;
alter table public.drafts add column if not exists parent_draft_id uuid references public.drafts (id);

alter table public.drafts drop constraint if exists drafts_sequence_chk;
alter table public.drafts add constraint drafts_sequence_chk check (sequence in (1, 2));
alter table public.drafts drop constraint if exists drafts_follow_up_chk;
alter table public.drafts add constraint drafts_follow_up_chk check ((sequence = 1 and parent_draft_id is null) or (sequence = 2 and parent_draft_id is not null));

-- The follow-ups of a first message (the outreach list and the guard look a first message's follow-up up by its parent).
create index if not exists drafts_parent_draft_idx on public.drafts (parent_draft_id) where parent_draft_id is not null;

-- ---------- 2. One version number per company, sequence and version ----------
alter table public.drafts drop constraint if exists drafts_company_sequence_version_key;
alter table public.drafts add constraint drafts_company_sequence_version_key unique (company_id, sequence, version);
alter table public.drafts drop constraint if exists drafts_company_id_version_key;

-- ---------- 3. Atomic edit, per sequence ----------
-- Same function as in 20261210010000_be_m5_drafts_columns.sql with two changes: the newest version is the newest of the draft's own company AND sequence, and the new version keeps the
-- draft's sequence and parent. The old row is locked first, so two edits of the same draft cannot both win. Called by the server with the service role only.
create or replace function public.edit_draft_version(
  p_org_id uuid,
  p_from_id uuid,
  p_new_id uuid,
  p_subject text,
  p_segments jsonb,
  p_validator jsonb,
  p_evidence jsonb,
  p_requested_by uuid
)
returns setof public.drafts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d_old public.drafts%rowtype;
  d_new public.drafts%rowtype;
  newest integer;
begin
  select * into d_old from public.drafts where org_id = p_org_id and id = p_from_id for update;
  if not found or d_old.state <> 'DRAFT_READY' then
    return;
  end if;
  select max(version) into newest from public.drafts where company_id = d_old.company_id and sequence = d_old.sequence;
  if newest <> d_old.version then
    return;
  end if;
  update public.drafts set state = 'EDITED' where id = d_old.id;
  insert into public.drafts (id, org_id, company_id, version, sequence, parent_draft_id, subject, segments, validator_result, evidence, state, requested_by)
  values (p_new_id, p_org_id, d_old.company_id, d_old.version + 1, d_old.sequence, d_old.parent_draft_id, p_subject, p_segments, p_validator, p_evidence, 'DRAFT_READY', p_requested_by)
  returning * into d_new;
  return next d_new;
  return;
exception
  when unique_violation then
    return; -- another request wrote the next version first; the update above is rolled back with this block
end;
$$;

revoke all on function public.edit_draft_version(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.edit_draft_version(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, uuid) to service_role;

comment on column public.drafts.sequence is 'CR-015 phase D (WS-BE): 1 = first message, 2 = follow-up. The newest version is per company and sequence.';
comment on column public.drafts.parent_draft_id is 'CR-015 phase D (WS-BE): for a follow-up (sequence 2), the first message draft it follows; null for a first message.';
