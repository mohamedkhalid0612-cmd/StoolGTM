-- M5 drafting and human approval (WS-BE). Adds columns, one index and two atomic functions to the existing `drafts` table (M0). Nothing is dropped or renamed.
-- Contract: lib/contracts/draft.ts. Rules: project-docs/m5-kickoff.md decisions 8, 10, 11, 12, 14.
-- `drafts` stays server-written: users never read or write it through their own session (RLS has no policy, WS-SEC adds one only if a user-session read is ever needed).
-- Every write is made by the server with the service role, scoped by the verified organization id (ERR-CO-025, rls-matrix.md).
--
--   requested_by         : who asked for this version (the person who generated, regenerated or edited it). Used for the "you wrote this" self-approval note. Never sent to the browser.
--   evidence             : the evidence snapshot the validator checked the draft against (claim, quote, source address, label, time retrieved). Findings are replaced by a new research run,
--                          so a draft keeps its own copy. Company level only: no contact finding is ever stored here.
--   consent_confirmed_at : when the reviewer confirmed prior consent (Germany, FR-APR-5); consent_confirmed_by already exists.
--   rejected_by/_at      : who rejected the draft and when (the reason is the existing rejection_reason column).
--   revoked_at           : when an approval was withdrawn (the queue shows how long a revoked draft has been waiting again).
--   exported_at          : when the draft was exported (decision 12: copy keeps APPROVED, export makes EXPORTED).

alter table public.drafts add column if not exists requested_by uuid references auth.users (id) on delete set null;
alter table public.drafts add column if not exists evidence jsonb not null default '[]'::jsonb;
alter table public.drafts add column if not exists consent_confirmed_at timestamptz;
alter table public.drafts add column if not exists rejected_by uuid references auth.users (id) on delete set null;
alter table public.drafts add column if not exists rejected_at timestamptz;
alter table public.drafts add column if not exists revoked_at timestamptz;
alter table public.drafts add column if not exists exported_at timestamptz;

-- Shape checks for new rows only (`not valid`: no scan of old rows, which cannot exist yet because no code wrote drafts before M5).
alter table public.drafts drop constraint if exists drafts_segments_array_chk;
alter table public.drafts add constraint drafts_segments_array_chk check (jsonb_typeof(segments) = 'array') not valid;
alter table public.drafts drop constraint if exists drafts_evidence_array_chk;
alter table public.drafts add constraint drafts_evidence_array_chk check (jsonb_typeof(evidence) = 'array') not valid;

-- The approval queue lists DRAFT_READY (and other states) of one organization, oldest first. unique (company_id, version) already indexes a company's versions.
create index if not exists drafts_org_state_created_idx on public.drafts (org_id, state, created_at);

-- Atomic edit (decision 8): the draft (still DRAFT_READY and the newest version of its company) becomes EDITED and the edited text is saved as version n+1 in DRAFT_READY.
-- Returns the new row, or nothing when the draft is no longer DRAFT_READY, is not the newest version, or another request wrote version n+1 first. Nothing is saved in that case.
-- The old row is locked first, so two edits of the same draft cannot both win. Called by the server with the service role only.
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
  select max(version) into newest from public.drafts where company_id = d_old.company_id;
  if newest <> d_old.version then
    return;
  end if;
  update public.drafts set state = 'EDITED' where id = d_old.id;
  insert into public.drafts (id, org_id, company_id, version, subject, segments, validator_result, evidence, state, requested_by)
  values (p_new_id, p_org_id, d_old.company_id, d_old.version + 1, p_subject, p_segments, p_validator, p_evidence, 'DRAFT_READY', p_requested_by)
  returning * into d_new;
  return next d_new;
  return;
exception
  when unique_violation then
    return; -- another request wrote the next version first; the update above is rolled back with this block
end;
$$;

-- Atomic export (decision 12): every listed draft must be APPROVED or already EXPORTED; then the APPROVED ones become EXPORTED. If any listed id is missing, belongs to
-- another organization or is in another state, nothing changes and nothing is returned. Returns every listed draft after the change.
create or replace function public.export_drafts(p_org_id uuid, p_ids uuid[], p_at timestamptz)
returns setof public.drafts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  wanted integer;
  usable integer;
begin
  select count(*) into wanted from (select distinct unnest(p_ids) as id) s;
  perform 1 from public.drafts where org_id = p_org_id and id = any (p_ids) order by id for update;
  select count(*) into usable from public.drafts where org_id = p_org_id and id = any (p_ids) and state in ('APPROVED', 'EXPORTED');
  if wanted = 0 or usable <> wanted then
    return;
  end if;
  update public.drafts set state = 'EXPORTED', exported_at = p_at where org_id = p_org_id and id = any (p_ids) and state = 'APPROVED';
  return query select * from public.drafts where org_id = p_org_id and id = any (p_ids);
end;
$$;

revoke all on function public.edit_draft_version(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.edit_draft_version(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, uuid) to service_role;
revoke all on function public.export_drafts(uuid, uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.export_drafts(uuid, uuid[], timestamptz) to service_role;

comment on column public.drafts.evidence is 'M5 (WS-BE): evidence snapshot the validator checked the draft against; company level only.';
comment on column public.drafts.requested_by is 'M5 (WS-BE): who generated, regenerated or edited this version; never sent to the browser.';
