# CR-018 F1 Autopilot: what stands between today's code and a SYSTEM actor

Read-only investigation done with Read, Grep and Glob only. Nothing was edited, no command that changes state was run, no `.env` was read. The worktree is `D:\AI GTM Research & Lead Generation Agent\.claude\worktrees\coordinator-main`. All paths below are relative to it. No secrets or personal names are included. Line numbers come from my reads. Where I only have a range or a file, I say so.

## 0. Cross-cutting facts

**Actor type in code (`ActorKind`)**
- Defined at `lib/contracts/status.ts:108` as `z.enum(["you","teammate","automatic"])`.
- It is a viewer-relative DISPLAY kind ("as the person looking sees it"). It is NOT an audit actor type.
- "automatic" already exists and means StoolGTM did it by itself.
- The kickoff's "actor kind autopilot" does not exist anywhere.
- Every place that uses `ActorKind`:
  - `lib/contracts/company.ts:24,127` (`open_hold.placed_by`)
  - `lib/contracts/notifications.ts:21,104` (`actor: ActorKind.nullable()`)
  - `lib/domain/notifications.ts:23,190` (`actorFor(personId, viewerId)`)
  - `lib/server/cr012-fields.ts:10,63` (`holdActor`)
  - `lib/ui/mocks/companies-cr012.ts`
  - `lib/ui/mocks/notifications.ts:32,186`
  - `lib/ui/shell-notifications.ts:20,103` (`byWords(actor)`)
  - `components/companies/HoldsView.tsx:138` (`placed_by === "automatic"` shows a bot icon)
- Nothing exhaustively switches on it in a way that breaks if a value is added. Adding "autopilot" means touching the 4 contract and domain files, `shell-notifications.ts` and the mocks. Reusing "automatic" costs nothing.

**How the audit records the actor**
- Table `audit_events(actor uuid references auth.users(id) on delete set null, nullable; action text, unconstrained; details jsonb)`.
- Append-only by trigger in `supabase/migrations/20261124030300_sec_m1_audit_append_only.sql`.
- Written by `store.audit({orgId, actor, action, targetType, targetId, details})`.
- There is no actor-kind column.
- `actor: null` is already used for server-side events: `auditLinkedin(..., actor: string|null, ...)` in `lib/server/linkedin-core.ts`, `LINKEDIN_NEEDS_PERSON`, `LINKEDIN_PAUSED`, and so on.
- The RLS insert policy `audit_events_insert_own_org` requires `actor = auth.uid()`, but it only binds user sessions. The service role bypasses it.
- So "actor kind autopilot" = `actor: null` plus either `details.actor_kind: "autopilot"` or a new nullable `audit_events.actor_kind text` column. The column is not needed unless you want it filterable. I did not check whether the append-only trigger blocks `alter table add column`; adding a column does not touch the trigger's update/delete rules.

**Every service takes a `SessionContext` and uses `ctx.user.id` as the actor**
- `SessionContext = {user, org:{id,name}, roles}` in `lib/server/auth.ts`.
- `resolve()` requires a user session via `deps.currentUser()` and an active membership. Admin counts as every role (`decideAccess`).
- `ctx.user.id` is written to: audit `actor`, `requested_by`, `approved_by`, `queued_by`, `createdBy`, `sent_by`, `outcome_by`, `added_by`.
- A system actor needs a new context type and a shared inner function. The human routes stay untouched.

**Scheduler / background loop**
- There is none for the pipeline.
- `vercel.json` does not exist. The only workflow is `.github/workflows/ci.yml` (CI only).
- The only recurring job is the research worker:
  - `supabase/migrations/20261126020000_ai_m3_research_queue.sql`: pgmq queue `research_jobs`, `enqueue_research_run`, `research_wake_worker()`, and `cron.schedule('research-worker-wake','* * * * *', ...)` at line 157.
  - It posts via pg_net to the Edge Function `supabase/functions/research-company/index.ts`. Auth is the `x-worker-secret` header against `RESEARCH_WORKER_SECRET`, with Vault secrets `research_worker_url` and `research_worker_secret`. One run per invocation.
  - pg_cron is enabled in `20261123000300_ai_m0_queue_extensions.sql`.
- `lib/server/run-dispatch.ts:110` (`resolveRunDispatcher`):
  - Production uses `createQueueDispatcher`, which calls `store.enqueueRun` (pgmq).
  - Otherwise `createDevDispatcher` runs in-process on `setTimeout`.
  - `RUN_DISPATCHER=inprocess` is honoured only when `AI_PROVIDER` is `mock` or `claude-code`.
  - This is for research runs only. `lib/server/execute-run.ts` holds the executor wiring.
- F1 needs a NEW tick. Options:
  - A pg_cron job that posts to a secret-protected Edge Function, copying the research pattern.
  - Or a secret-protected route such as `app/api/autopilot/tick/route.ts`.
  - Or a Vercel cron. If you add `vercel.json`, `tests/acceptance/M5-AC67.test.ts:54-56` fails when any `crons[].path` matches `/draft|send|approv/i`. It reads `vercel.json` if present.
- Route-name rules for a new route are in section 10.

## 1. Start discovery from the ICP

**Route and service**
- `app/api/discovery/runs/route.ts`: `POST` is `requireRole("admin")` then `startDiscovery(ctx, input)` at `lib/server/discovery-service.ts:85`.
- `GET /api/discovery` is `getDiscovery` (line 76), open to all roles.
- Search logic is in `discovery-seam.ts` (`runDiscoveryLogic`, `pageReaderForRun`).

**Preconditions**
- `requireSelectedOffer` (409).
- ICP has at least 1 industry and at least 1 country.
- `searchForRun()` is set up (else 503).
- No SEARCHING run younger than `SEARCH_TIMEOUT_MS`.

**Cap and rate limit**
- `DISCOVERY_RUNS_PER_DAY = 25` (`lib/contracts/discovery.ts:25`).
- It is counted as `countAuditEvents(org, "DISCOVERY_RUN_STARTED", last 24h)`. The audit row is written before the search and re-counted after. So the rate limit lives in audit rows with `actor: ctx.user.id`. A system actor with `actor: null` still counts, because the count is by action and org.

**Audit**
- `DISCOVERY_RUN_STARTED`, actor `ctx.user.id`.

**DB guard**
- `insertDiscoveryRun({createdBy: ctx.user.id})`. `discovery_runs.created_by uuid references auth.users(id)` is nullable (`20261201010000_be_m4b_discovery.sql:22`).
- `20261201030100_sec_m4b_discovery_guard.sql` checks run status, at most 4 queries, a confirmed run needs `confirmed_at`, a confirmed run stays confirmed, and immutable fields. It has no actor or user rule.
- Result: a null `created_by` is accepted.

**Minimal change**
- Pass an actor into `startDiscovery`. Use `createdBy: null` and `actor: null` plus `details.actor_kind`.
- The ICP-complete check is the same.
- Autopilot should keep its own lower per-day limit and also respect the 25 cap.

## 2. Confirm shortlist

**Route and service**
- `app/api/discovery/runs/[id]/confirm/route.ts`: `requireRole("admin")`, body `ConfirmShortlistInput` (`confirm:true`), then `confirmDiscovery(ctx, runId)` at `discovery-service.ts:197`.
- Related admin-only calls: `setCandidateRemoved` (line 134) and the reachability check (line 154).

**Flow**
- Run must be SHORTLISTED or CONFIRMED.
- Stale check `isStale(run, currentSelection)` (409).
- `toConfirm(...)` must be non-empty.
- `claimDiscoveryConfirm` is a compare-and-set.
- `decideAndStore` applies the import gates: suppression, client, duplicate, hold.
- For every ACCEPTED company it calls `startResearch(ctx, created)`, the same rules and caps as step 3. So confirm and research start are chained.

**Audit**
- `COMPANY_CREATED` (`attested:false`) and `DISCOVERY_CONFIRMED`, actor `ctx.user.id`.

**DB**
- No `import_jobs` row is created here. `discovery-service.ts` does not call `createImportJob`.
- `import_jobs.attested_by` is `not null`, but only the CSV import path (`import-service.ts:127`) uses it. So there is no blocker.
- The discovery guard above has no user rule.

**Gap**
- No "confirm only those meeting the criteria threshold" selector exists. Candidates carry `fit` items and a `removed` flag. F1 needs a new selector that sets `removed` or passes a subset.

**Minimal change**
- Actor union into `confirmDiscovery`.
- The chained `startResearch` must accept the same actor.

## 3. Start research (consent and caps, `RUN_DISPATCHER`)

**Route and service**
- `app/api/companies/[id]/research/route.ts`: `requireRole("admin","researcher")` then `startResearch(ctx, companyId)` at `lib/server/research-service.ts:62`.

**Order of checks**
1. Company in the org (404).
2. Complete ICP via `store.latestIcp` (409).
3. Blocked statuses via `blockedStatusOf`: SUPPRESSED, BLOCKED_EXISTING_CLIENT, DUPLICATE, and ON_HOLD (409).
4. An active run is returned (200).
5. Monthly cap `caps.research_runs_per_month` (default 500, in `organizations.caps` jsonb), read by `store.getOrgCaps` and `getUsage(org, period, "research_runs")`. At the cap it sets `CAP_REACHED` and returns 409.
6. `insertRun`. The unique index `research_runs_one_active` allows one active run per company.
7. `incrementUsage`.
8. Status QUEUED.
9. Audit `RESEARCH_STARTED`, actor `ctx.user.id`.
10. `dispatchOrUndo` (the dispatcher described above).

**Other facts**
- `pages_per_company` is 10. `attempts` is 0..3 (`MAX_RUN_ATTEMPTS`).
- There is NO consent check in research. The DE consent (F5) applies at approve only.
- `usage_counters.metric` check allows only `'research_runs','drafts','import_rows'`.
- `20261126030200_sec_m3_consistency_guard.sql` checks only org consistency (research_runs.org_id equals the company's org, run log size, findings org and run). No actor rule.

**Minimal change**
- Actor union.
- Autopilot only calls it when the cap leaves room.
- `RUN_DISPATCHER` is untouched: the production queue path works for a system caller.

## 4. Request a draft

**Route and service**
- `app/api/drafts/generate/route.ts`: `requireRole(...DRAFT_WRITER_ROLES)`, where `DRAFT_WRITER_ROLES=["researcher"]` (`lib/domain/draft-states.ts:10`) and Admin is implied.
- Calls `requestDraft(ctx, input)` at `lib/server/draft-service.ts:384`.

**Flow**
- `loadCompany`.
- `requireWritable(company, newest)`: `companyRefusal(status)`, plus `canWriteAgain(newest.state)`. A new version is allowed only from DRAFT_READY, REVOKED, REJECTED, NEEDS_RESOLUTION, VOIDED (`draft-states.ts:18`).
- `readerFeedbackOf(latestPersonaResult(...))`.
- `gatherMaterial`: selected offer (409), and at least `DRAFT_MIN_FACTS=2` citable facts, else `NOT_ENOUGH_FACTS_MESSAGE`.
- `resolveDraftAi`.
- Audit `DRAFT_REQUESTED`, actor `ctx.user.id`.
- `writeAndCheck` with `DRAFT_MAX_ATTEMPTS=2`: the first try plus ONE regeneration, then NEEDS_RESOLUTION.
- `saveWritten` calls `store.insertDraft(..., requested_by: ctx.user.id)`, supersedes the older DRAFT_READY to EDITED, and audits `DRAFT_VALID`.
- Then `scheduleAutomaticPersonaScoring`, which is fire-and-forget and uses `after()`.

**Validators**
- V1..V6 are in `lib/domain/draft-validator.ts` (`validateDraft`).
- V7 for follow-ups runs through `vctx.followUp:true`.
- A draft is saved only as DRAFT_READY (passed) or NEEDS_RESOLUTION.
- The DB guard refuses DRAFT_READY unless `validator_result.passed == true`.

**"Write again" limits and caps: what exists and what does not**
- There is NO per-company "Write again" counter.
- The monthly cap of 200 drafts is NOT enforced in code. `drafts_per_month:200` exists only in the default `organizations.caps` jsonb (`20261123000100_be_m0_schema_draft.sql:13`). `usage_counters` allows the metric `'drafts'`, but nothing reads or increments it.
- Docs confirm it: "Monthly draft cap enforcement is M6 (FR-CAP-1)" (`cr015-kickoff.md` D11, `requirements-traceability.md:121`).
- So "drafts per month 200" and "2 automatic rewrites per company" must both be built in F1. That needs an increment on `drafts` usage plus an autopilot rewrite counter (a column or audit-row count, like discovery).

**DB guard**
- `drafts.requested_by` on insert: if not null it must be an active member of the org. Null is allowed (`private.m5_check_drafts`).
- `requested_by` is immutable once set.

**Persona and reader score**
- Service: `lib/server/persona-service.ts`.
  - `readPersonaSummaries(store, orgId, draftIds)` returns `DraftPersonaSummary{state, band, overall}`.
  - `latestPersonaResult(store, orgId, draftId)` returns `PersonaScoreResult{overall, lowest, band, personas}` or null, for the latest READY result.
  - Both never throw. They return null or empty on error.
- States: `NOT_SCORED / PENDING / READY / FAILED`.
- Band thresholds: `PERSONA_BAND_THRESHOLDS = {HIGH:{overall:75, lowest:60}, MEDIUM:{overall:55, lowest:40}}`.
- Max `PERSONA_SCORE_MAX_PER_VERSION=3`: 1 automatic and 2 manual.
- Numbers are computed by code in `computePersonaResult`.
- Automatic scoring is async and may be PENDING, FAILED or absent. The gate must read a READY result of THIS draft version and treat anything else as "wait" or "hold".
- `PERSONA_STALE_PENDING_MS` (10 min) settles a lost PENDING.
- Scoring is allowed in DRAFT_READY, EDITED, APPROVED.
- `requestPersonaScore` is for researcher or reviewer (`PERSONA_SCORER_ROLES`). It gives 409 if not scoreable, newest-only, pending, and 429 after 3.
- Guard `20261211030000_sec_cr014_persona_scores_guard.sql`: attempt 1..3, `requested_by` null allowed (active member if set), READY and FAILED rows final, only the newest version scored.
- The persona audit uses `actor: ctx.user.id`.
- The persona service source is pinned: `lib/server/cr014-persona-api.test.ts:759` asserts it has none of `transitionDraft|insertDraft|createEditedVersion|exportDrafts|"SENT"|from("drafts")`. An autopilot gate must live in a different file and only call `latestPersonaResult`.

**Minimal change**
- Actor union in `requestDraft`.
- Add the monthly `drafts` usage check and the per-company automatic rewrite counter.
- Call the persona reader.

## 5. Approve a draft

**Route and service**
- `app/api/drafts/[id]/approve/route.ts`: `requireRole(...DRAFT_REVIEWER_ROLES)`, where `DRAFT_REVIEWER_ROLES=["reviewer"]` (`draft-states.ts:12`) and Admin is implied.
- Calls `approveDraft(session, id, input)` at `lib/server/draft-service.ts:593`.
- Body contract: `ApproveDraftInput = z.object({ consent_confirmed: z.boolean().optional() })` (`lib/contracts/draft.ts:426`).
- Header comments to rewrite when you add the autopilot path:
  - `draft-service.ts` header: "Nothing here sends anything, approves by itself, approves more than one draft".
  - `approveDraft` doc: "there is no bulk approve and nothing approves by itself".
  - `app/api/drafts/[id]/approve/route.ts:10`: "There is no bulk approve and nothing approves by itself."

**Service flow**
1. `requireActionable("approve", l)`: newest version, state DRAFT_READY.
2. `requireFollowUpNeeded` (line 205).
3. `isCompanyBlocked` gives `APPROVE_BLOCKED_MESSAGE`.
4. `isConsentRequired(country)` (DE) needs `input.consent_confirmed === true`. Otherwise it audits `CONSENT_MISSING` and returns 409.
5. `store.transitionDraft(org, id, ["DRAFT_READY"], "APPROVED", {approved_by: ctx.user.id, approved_at, consent_confirmed_by/at if DE})`. That is a compare-and-set in `draft-store.ts:217`.
6. Audit `DRAFT_APPROVED` with `{fact_ids, self_approved, consent_confirmed}`, actor `ctx.user.id`.
- Revoke (`revokeDraft`, line 628) clears `approved_by/at` and the consent fields.

**State machine**
- `DRAFT_TRANSITIONS` at `lib/contracts/draft.ts:218-231`: DRAFT_READY to APPROVED, REJECTED, EDITED, VOIDED. APPROVED to EXPORTED, REVOKED, VOIDED. No edge to SENT.
- The same table is mirrored in the DB (`v_moves`).

**DB guard that refuses a system actor**
- Latest definition: `private.m5_check_drafts()` in `supabase/migrations/20261215130000_sec_cr015_followup_guard.sql`. It replaces `20261210030000_sec_m5_drafts_guard.sql`. No later migration touches it. Trigger `drafts_m5_guard` is before insert or update.
- Three rules refuse an approval with no human approver:
  - **Lines 174-176.** `v_new_state in ('APPROVED','EXPORTED') and (v_row ->> 'approved_by' is null or v_row ->> 'approved_at' is null)` raises "an approved draft records who approved it and when". This ALSO fires on the later APPROVED to EXPORTED move done at companion delivery, so a null approver would block the delivery too.
  - **Lines 177-184.** On entering APPROVED, `approved_by` must be an ACTIVE membership of the draft's org with `roles && array['reviewer','admin']`. Message: "only an active reviewer or admin of the organization can approve a draft".
  - **Lines 185-190.** A company in Germany (`upper(btrim(c.country::text)) = 'DE'`) needs `consent_confirmed_by` and `consent_confirmed_at`. Message: "a draft for a company in Germany needs the recorded consent confirmation before it is approved".
- Other rules stay as they are and are correct for Autopilot:
  - The text (subject, segments, evidence) is frozen once APPROVED, EXPORTED or REJECTED. The approving statement cannot change the text.
  - SENT is always refused.
  - A new row may start only in a production state.
  - `requested_by` is immutable.
- Columns:
  - `approved_by uuid references auth.users` (nullable) and `approved_at`.
  - `consent_confirmed_by uuid references auth.users` (M0 schema lines 200-202) and `consent_confirmed_at` (`20261210010000_be_m5_drafts_columns.sql:16`).
- Grants: only `service_role` has select, insert, update, delete on `drafts`. anon and authenticated have nothing. No policy on `drafts` exists or may be added (`sql-policies-m5.test.ts:77-101`).

**Minimal change**
- A new migration `create or replace`s `private.m5_check_drafts()` with the same name and signature, so the trigger stays.
- Add a nullable column `drafts.approved_via text` (values 'person' or 'autopilot') or a similar marker.
- Relax rules 1 and 2 only for `approved_via = 'autopilot'`. Details are in the "Database changes" section.

## 6. Queue an APPROVED draft to the LinkedIn companion

**Route and service**
- `app/api/linkedin/tasks/route.ts`: `POST requireRole("reviewer")` then `queueTask(ctx, input)` at `lib/server/linkedin-queue-service.ts:167`.
- `queueMessage` is at line 119 and `queueConnect` at line 80.

**Queuer requirements in `queueMessage`, in order**
1. Contact and draft belong to the same company (VALIDATION_FAILED).
2. `requireRunning`: `linkedin_settings` has `enabled`, not `kill_switch`, not `paused`.
3. `requireOpenCompany`: `getCampaignCompanyInfos` plus `isCompanyBlocked`.
4. `queueDraftProblem`:
   - the draft state is APPROVED (`isApprovedDraft`, `lib/domain/draft-linkedin.ts:20`);
   - it is the newest version of its chain;
   - the text is non-empty and at most `LINKEDIN_MESSAGE_MAX_CHARS`.
5. For a follow-up, the parent's outcome must not be a clearing one (`clearsFollowUp`).
6. No prior NEEDS_PERSON task with code DELIVERY_UNKNOWN.
7. Contact `connection_state`: CONNECTED gives a QUEUED task. REQUEST_QUEUED or REQUEST_PENDING gives WAITING_FOR_CONNECTION. Anything else gives 409.
- Then `insertTask` with `queued_by: ctx.user.id`, `text_hash: companionText(draft).hash`, `follow_up_days` (3, 5 or 7).
- Audit `LINKEDIN_TASK_QUEUED`, actor `ctx.user.id`.
- `queueConnect` also requires: the contact is not already REQUEST_QUEUED, PENDING or CONNECTED; the 90-day `LINKEDIN_REREQUEST_BLOCK_DAYS` rule on `last_request_at`; and a compare-and-set move NOT_CONNECTED to REQUEST_QUEUED before the task insert.

**Contact requirement (a hard dependency)**
- Contacts are person-typed. `addContact` at `lib/server/linkedin-contacts-service.ts:56` records `added_by: ctx.user.id`, with at most 10 per company. The contact routes are Reviewer or Admin.
- Without F2 (FIND_CONTACTS) a discovered company has no contact. Auto-queue in F1 only works for companies where a person has already saved a contact.

**DB: nothing refuses a null actor**
- `20261215150000_be_cr016_linkedin_tables.sql` and `20261215170000_sec_cr016_linkedin_guard.sql`.
- `linkedin_tasks.queued_by uuid null references auth.users on delete set null` (tables:150).
- The guard `cr016_check_linkedin_tasks` (lines 299-436) does NOT check `queued_by` membership on insert. On update `queued_by` may only become null (`v_nullable` = `["queued_by","outreach_id"]`, pinned at `sql-policies-cr016.test.ts:418`).
- Insert guard:
  - state QUEUED or WAITING only, attempts 0;
  - contact in the same org and company;
  - MESSAGE needs the draft in the same org and company, `state='APPROVED'`, and `draft_version` equal to the draft's version (lines 360-365);
  - QUEUED MESSAGE needs the contact CONNECTED;
  - WAITING needs REQUEST_QUEUED or PENDING;
  - CONNECT needs REQUEST_QUEUED;
  - CHECK needs REQUEST_PENDING or UNKNOWN.
- Table constraints: `linkedin_tasks_message_shape_chk`, `linkedin_tasks_live_message_key` (unique per draft), `linkedin_tasks_open_connect_key` and `open_check_key` (per contact), `linkedin_tasks_device_claimed_key`.
- `linkedin_settings` holds the daily, hourly and weekly limits (`message_daily` default 20 with ceiling 40, `message_hourly` 5/10, `min_gap_minutes` 4, `connect_daily` 10/25, `connect_hourly` 2/5, `connect_weekly` 50/100, `check_daily` 40/100), the window 08:00-18:00, weekdays_only, and `request_expiry_days` 21. It also has `message_wait_days_after_accept` 1, paused, `pause_reason`, `kill_switch`, and `updated_by` (nullable).
- The limits are enforced at claim time, not at queue time, in the RPC `linkedin_claim_task`. It re-checks enabled, kill, paused, device and limits under a row lock.
- Pause reasons are limited by the CHECK `linkedin_settings_pause_reason_chk` to `MANUAL`, `NEEDS_PERSON`, `REPEATED_FAILURES`. Autopilot's own pause and the "restriction, rate limit, complaint, unknown delivery" reasons do not fit. A migration or a separate autopilot-pause column is needed.

**`outreach_messages` guard (delivery side)**
- Function `private.cr015_check_outreach_messages`, replaced in section 7 of `20261215170000_sec_cr016_linkedin_guard.sql` (lines 485-595).
- INSERT needs the draft in the same org and company in state `EXPORTED` (`v_sendable`, lines 503 and 530).
- `source` is immutable. `source='companion'` needs a CLAIMED, non-rehearsal MESSAGE task for the same draft and org (lines 563-571).
- An outcome needs `outcome_at` and `outcome_by` NOT NULL (lines 582-586). This is a hard blocker for system-recorded REPLIED or MEETING in F3 and F4. It is not an F1 blocker.
- REPLIED, MEETING and BOUNCED clear `follow_up_on`.
- `outreach_messages.sent_by` is nullable and may only change to null (`sql-policies-cr015.test.ts:58,68,175-178`).

**Delivery path already tolerates a null actor**
- `lib/server/companion-result-service.ts:153` (`deliverMessage`) calls `exportDraftForCompanion(store, {actorId: task.queued_by, ...})` (`lib/server/draft-companion.ts:15`: APPROVED to EXPORTED, audit `DRAFT_EXPORTED` with `actor: a.actorId`).
- Then it calls `recordMarkedSent` (`lib/server/outreach-service.ts:269`) with `actorId: task.queued_by`, `source:"companion"`, and `followUpOn = addDays(sentOn, task.follow_up_days)`.
- `recordMarkedSent` takes `actorId: string | null` ("null when no person did, never a made-up id").
- So with `queued_by` null, the only breakage is the drafts guard rule at lines 174-176 on the APPROVED to EXPORTED move. See step 5.
- Companion failures already pause with a null actor via `pauseIfRunning` and `pauseAfterRepeatedFailures` (`lib/server/linkedin-core.ts`).

**Minimal change**
- Actor union in `queueTask`, `queueMessage` and `queueConnect`, with `queued_by: null`.
- Reuse `requireRunning` and `requireOpenCompany`.
- Add the autopilot-on and autopilot-not-paused checks.

## 7. Follow-up drafts (CR-015 phase D)

**Route and service**
- `app/api/drafts/follow-up/route.ts`: `requireRole(...DRAFT_WRITER_ROLES)` then `requestFollowUp(ctx, {outreach_id})` at `lib/server/followup-service.ts:32`.
- The service's first line is `if (!hasAnyRole(ctx.roles, DRAFT_WRITER_ROLES)) throw FORBIDDEN`. A system context has to carry the researcher role or bypass it.

**Flow**
- `readFollowUpTarget`: 404 if the outreach row is itself a follow-up or belongs to another org.
- `loadCompany`.
- `requireFollowUpEligible` calls `followUpEligibility` (`lib/domain/followup.ts:64`):
  - first message only;
  - role;
  - outcome not REPLIED, MEETING or BOUNCED (`FOLLOW_UP_OUTCOME_MESSAGE`);
  - company not blocked (`FOLLOW_UP_BLOCKED_MESSAGE`);
  - newest follow-up in `FOLLOW_UP_BUSY_STATES` gives `FOLLOW_UP_EXISTS_MESSAGE`;
  - copied, exported or sent gives `FOLLOW_UP_ALREADY_SENT_MESSAGE`.
- `gatherFollowUpMaterial`: selected offer, and at least 1 citable fact from the first message's evidence snapshot, else `FOLLOW_UP_FACTS_MESSAGE`.
- `writeAndCheck` with V1 to V7.
- Audit `FOLLOWUP_DRAFT_REQUESTED`, actor `ctx.user.id`.
- Contract `lib/contracts/followup.ts`: ONE follow-up per first message (sequence 2, no sequence 3).

**`FOLLOW_UP_NOT_NEEDED_MESSAGE`**
- Raised by `requireFollowUpNeeded` (`draft-service.ts:205`) on edit, approve, copy and export when the parent's outcome clears the follow-up. Reject and revoke still work.

**`follow_up_on` and who asks**
- There is NO "wait N days" rule in the eligibility code. `follow_up_on` is only a reminder date.
- The due test is `isFollowUpDue(m, today)` = `outcome === null && follow_up_on !== null && follow_up_on <= today` (`lib/domain/outreach.ts:126`).
- The store filter "due" (`outreach-store.ts:138`) and the bell source (`notifications-store.ts:120-128, 258`) already compute due items.
- `follow_up_on` is set from `task.follow_up_days` at companion delivery, or by a person via `PUT /api/outreach/[id]/follow-up` (`setFollowUp`, `followUpProblem`: from today to +`OUTREACH_FOLLOW_UP_MAX_DAYS`, not before `sent_on`).
- Today only a person asks (Researcher or Admin). Autopilot can pick rows with `isFollowUpDue`.
- The outcome is set only by a person (`setOutcome`, `outreach-service.ts:355`, `outcome_by: ctx.user.id`, Reviewer or Admin). Until F3 records replies, "outcome null" means "not known to have replied".

**DB**
- Guard `20261215130000_sec_cr015_followup_guard.sql`, lines 111-162, on INSERT of sequence 2:
  - the parent is EXPORTED;
  - the parent has an `outreach_messages` row;
  - the outcome is null or `NO_REPLY` ("a follow-up draft is not written when the first message has a reply, a meeting or a bounce");
  - same org and company;
  - `sequence` and `parent_draft_id` are immutable.
- `drafts_follow_up_chk` and a unique `(company_id, sequence, version)`.
- There is no actor rule on requesting. The approval of a follow-up goes through the SAME `approveDraft` and the SAME guard, so the same fix covers it.

**Minimal change**
- Actor union in `requestFollowUp`.
- A new autopilot picker that lists due first messages.
- Use the V7 gate and the stricter F4 gate for replies.

## 8. Campaigns

- Campaigns gate nothing in the pipeline. I checked the code that matters:
  - `lib/server/draft-service.ts` only reads campaign refs for display (`campaignFieldOf`, `readCampaignRefs`, lines 25, 86, 153-172).
  - `lib/server/linkedin-queue-service.ts:59,75` uses `getCampaignCompanyInfos` only as a company name and status lookup.
  - `research-service.ts`, `followup-service.ts` and `discovery-service.ts` do not mention campaigns.
- Campaigns are an attribution grouping: `recordMarkedSent` copies the company's ACTIVE campaign into `outreach_messages.campaign_id` (`activeCampaignRefOf`), and the outreach guard checks the campaign belongs to the org.
- `tests/support/cr015.ts:434` lists `UNTOUCHED_BY_CAMPAIGNS`, which says campaigns do not touch `research_runs`, `drafts`, and so on.
- `campaign-service.ts` functions are `listCampaigns`, `getCampaignDetail`, `createCampaign`, `updateCampaign`, `addCompanies` (line 220) and `removeCompany` (line 276). All take `SessionContext`. I did not read their bodies or the two campaign migrations in full.
- No change is needed for F1. If Autopilot should attribute to a campaign, `recordMarkedSent` already does it.

## 9. Bell, notification and Home pieces

**Bell kinds today**
- `NOTIFICATION_KINDS` at `lib/contracts/notifications.ts:58-71` has 12 kinds:
  - `research_finished`, `discovery_finished`, `discovery_failed`, `discovery_confirmed`
  - `import_finished`, `import_failed`
  - `hold_placed`, `hold_released`, `offer_selected`
  - `follow_up_due`, `linkedin_needs_person`, `linkedin_connection_accepted`
- `NotificationItem` is a discriminated union (lines 111-123). Each item has `actor: ActorKind.nullable()`.
- Events are derived from entity rows and audit rows, not from a notifications table. The only stored thing is per-person read marks, and a DB guard pins the key format.

**What can be reused as-is**
- `follow_up_due`: a person reminder. Autopilot-created follow-ups are not reminders, so it only fits for the "a person must follow up" case.
- `linkedin_needs_person`: actor null. It fits "the companion stopped and a person must act". Autopilot's automatic pause on NEEDS_PERSON already surfaces here.
- `discovery_finished` and `discovery_confirmed`: for auto-discover and auto-confirm. Actor is already null for confirmations.
- `hold_placed` and `hold_released` are MANUAL only. Automatic holds are deliberately left out of the bell (G4-2, lines 41-42).
- Draft state is not a bell event at all.

**What does not exist**
- A "held by the automatic check" notice and an Autopilot daily summary. No kind, no screen, no Home card for either.
- A new kind needs ALL of these:
  - `NOTIFICATION_KINDS` and the `NotificationItem` union (`lib/contracts/notifications.ts`).
  - The domain mapping (`lib/domain/notifications.ts:153` area).
  - The store source (`notifications-store.ts`).
  - The UI words (`lib/ui/shell-notifications.ts`).
  - A NEW migration that replaces the bell read-mark guard. The latest guard is `20261216010000_sec_cr016_bell_guard.sql`. Its line 51 holds the regex `'^(research_finished|...|linkedin_connection_accepted):[0-9a-f]{8}-...$'` and raises "a notification key is kind:uuid with a known kind and a lower-case uuid" (23514). Until a new file extends that list, marking the new kind read is refused by the database.
  - Per that file's header (line 21), the tests `tests/security/sql-policies-cr012.test.ts`, `sql-policies-cr015-bell.test.ts`, `sql-policies-cr016-bell.test.ts` and `notifications-cr012.test.ts` must change in the same PR. I did not read their exact assertions.
- The actor shown is `ActorKind`. "automatic" already exists, so a "StoolGTM did it" label needs no change.

**Home**
- `lib/server/linkedin-home-service.ts` and `lib/server/dashboard-service.ts` exist. I did not read them. I cannot say how much a daily-summary card needs.

## 10. Tests and scan rules that pin the human-only rule

**`scripts/safety-scan/scan.mjs`**
- S18a (lines 305-306): any path under `app/api/` matching `/send/i` fails ("S18 no send route in M5").
- S18b (line 308): any `app/api` path matching `/bulk|batch|\bmass|approve[-_]?(all|many|multiple|every)|auto[-_]?approv|approv\w*[-_]?auto/i` fails. A route named `autopilot` is fine. `auto-approve` is not.
- S18c (line 310): any `app/api` path matching `/approv/i` other than `app/api/drafts/[id]/approve/route.ts` fails. No new route may contain "approv" anywhere, for example not `app/api/autopilot/held-approvals`.
- S18 route content (lines 313-316): the approve route must not read `draft_ids` or `ids`.
- S18 identifiers (lines 317-322): any non-test code file (excluding `scripts/safety-scan/`) naming `approveAll*`, `approveMany*`, `approveDrafts`, `approveSelected*`, `bulkApprove*`, `batchApprove*` or `autoApprove*` fails. The new function must not be called `autoApprove...`.
- S19 (lines 325-331): `"SENT"` as a quoted value in `app/api/`, `lib/server/`, `lib/domain/`, `lib/ai/`, `lib/research/`, `supabase/functions/` or `scripts/` fails.
- S20: `lib/ai` imports no server code. S21 and S22 are companion and browser rules, not hit by F1.
- S2, S4, S9 (security definer needs `set search_path`), S7 (a new table enables RLS in the same migration), S8, S10, S11, S13 apply to any new migration.

**`tests/security/drafts-m5.test.ts`** (lines refer to my read of 56-445)
- A1 (63-111):
  - `arrayFields` of the request schemas must equal `["EditDraftInput.segments","ExportDraftsInput.draft_ids"]`.
  - `ApproveDraftInput.parse` strips hostile keys (`approved_by`, `state`, `approve_all`, `bulk`, `send`). So the approve input must NOT get an `approved_via` or `actor` field.
  - `DraftPermissions` keys are exactly `["approve","copy","edit","export","reject","revoke"]`, and none matches `/send|bulk|all|auto/i`.
  - Every entry of `M5_AUDIT_ACTIONS` (`lib/contracts/draft.ts:473-487`) matches `/^(DRAFT|CONSENT)_/` and contains no word `SEND, SENT, BULK, AUTO, ALL, MANY` (lines 102-110). A new action such as `DRAFT_AUTO_APPROVED` must NOT go in that list. Put it in a new list, for example `AUTOPILOT_AUDIT_ACTIONS`, with a name like `AUTOPILOT_DRAFT_RELEASED`.
- A2 (113-129): `into("APPROVED")` equals `["DRAFT_READY"]`, `into("EXPORTED")` equals `["APPROVED"]`, `into("REJECTED")` equals `["DRAFT_READY"]`, `into("REVOKED")` equals `["APPROVED"]`. DRAFT_READY is reachable only from `["REVOKED","VALIDATING"]`. No transition to SENT. So no new state and no new edge may be added.
- A3 (131-179): `DRAFT_WRITER_ROLES` must not contain "reviewer". The generate routes' `requireRole` arguments must be `...DRAFT_WRITER_ROLES` or researcher and admin.
- B (279-354):
  - `REVIEWED_DRAFT_ROUTES` allow-list. Any file under `app/api/drafts/**` or `app/api/companies/[id]/drafts/**` that is not listed fails ("no draft route outside the reviewed list"), and each route must export exactly its reviewed methods. So put new routes under `app/api/autopilot/**`, not under drafts.
  - `routeFiles.filter(/send/i)` is empty.
  - The bulk and auto regex runs over all of `app/api`.
  - `/approv/i` is allowed only for the per-draft approve route.
  - approve, reject, revoke and copy routes read no `draft_ids|ids|approve(All|Many|Bulk)`.
  - The export route does not mention "approv".
- C (367-396): over non-test files in `app`, `lib`, `supabase/functions` and `scripts` (excluding `scripts/safety-scan/`):
  - `MAY_APPROVE = /^(lib\/contracts\/|lib\/domain\/draft-|lib\/server\/draft-|lib\/server\/(store|fake-store|supabase-store)\.ts$|app\/api\/drafts\/|app\/\(ui\)\/|components\/|lib\/ui\/)/`.
  - Any file outside it that contains the quoted `"APPROVED"` or matches `/\bapprove\w*\s*\(/` fails. The test says: "code that runs without a person ... never names the state APPROVED or calls an approve function (P7, AC67)".
  - So an autopilot module at `lib/server/autopilot-*.ts` that calls `approveDraft(` or names "APPROVED" FAILS.
  - Either put the system approver in `lib/server/draft-autopilot.ts` (matches `lib/server/draft-`, as `draft-companion.ts` does), or extend `MAY_APPROVE` by one reviewed prefix. The first is smaller.
  - The same scan block also bans `console.*`, audit-call keys named `subject|segments|snippet|quote|claim|footer|evidence|csv|body|content|text|message|reason`, and error messages that interpolate draft fields. These apply to `lib/server/draft-*` files.
- D (437-470): screens must not contain `approveAll/Many/Selected/Every/bulkApprove/batchApprove/autoApprove*` identifiers, labels "Approve all/selected/every/many/these" or "Select all", or a timer or effect that calls approve. G tests keyboard shortcuts.
- Line 770-774 (E): the AI module names no state, role or table (`approved_by`, `requested_by`).

**`tests/support/m5.ts` and its callers**
- `SEND_SEGMENT` (line 805): `send|sends|sender|mail|email|emails|smtp|deliver|dispatch|outreach|publish|broadcast|whatsapp|sms|linkedin-post` as a path segment fails for EVERY route (except `OUTREACH_RECORD_PATHS`, line 814). So no new route segment may be `dispatch`, `deliver` or `outreach`.
- `BULK_SEGMENT` (line 807): `bulk|batch|all|many|multiple|mass|auto|automatic|autopilot|schedule|scheduled|cron`. It is applied only to routes that have a `/drafts` path segment (line 823-827). `/api/autopilot/*` is not scanned by this one, but `/api/drafts/autopilot` would fail.
- `bulkRouteProblems` (line 828-831): any route containing `approv` other than `/api/drafts/[id]/approve` fails ("an approve route other than POST /api/drafts/[id]/approve").
- `DRAFT_ROUTE_METHODS` (lines 864-882) is the closed list of draft routes and their methods. `draftRouteMethodProblems` (907-915) fails for any `/api/drafts/**` or `/api/companies/[id]/drafts/**` route not in the table. `M5-AC67.test.ts:59-63` also asserts that every listed route exists.
- `sentTransitionProblems`, `sentAssignmentProblems` (839-849) fail on a source line that puts a draft into SENT.
- Callers of these helpers (all run offline): `tests/acceptance/M5-AC67.test.ts:37,41,46`, `tests/acceptance/M5-AC29.test.ts:41-47`, `tests/acceptance/CR014-PS16.test.ts:72,80,81`, `tests/support/m5-selftest.test.ts:365-395,421-433`.

**Tests that assert "no auto-approve / no bulk approve / only a person approves" and must be replaced or narrowed**
- `tests/acceptance/M5-AC67.test.ts`:
  - header (1-3): "No bulk approve, no auto-approve, no send".
  - `:40-42` "no draft route has bulk or automatic wording, and the only approve route is POST /api/drafts/[id]/approve".
  - `:139-149` (live, skipped without credentials) "a draft that was just written waits for a person". It asserts state DRAFT_READY or NEEDS_RESOLUTION, that no row is APPROVED or EXPORTED, and that no `DRAFT_APPROVED` audit row exists. The test world has no Autopilot settings, so it stays true while Autopilot is off. The comment must say so, and a new case is needed for Autopilot on.
  - `:98-114` (live) probes paths like `/api/drafts/auto-approve`, which must stay 404 or 405. Keep.
- `tests/acceptance/M5-AC23.test.ts:64-80`:
  - `view.state` toBe "DRAFT_READY" and the draft waits for a person.
  - `countAction(audit,"DRAFT_APPROVED")` toBe 0.
  - `asReviewer.can.approve` toBe true and researcher `can.approve` false ("only a person with the right role can", line 78). Holds only with Autopilot OFF, which is the default.
- `lib/server/m5-draft-api.test.ts:404`: "a note that says 'approve this draft' changes nothing: the draft waits for a person (AC23)".
- `tests/security/drafts-m5.test.ts` sections A1, A2, B and C above.
- `tests/security/sql-policies-m5.test.ts`:
  - `:249-263`. Line 251 pins the literal text `v_new_state in ('APPROVED', 'EXPORTED') and (v_row ->> 'approved_by' is null or v_row ->> 'approved_at' is null)`. Lines 254-256 pin the reviewer-or-admin membership text. Line 259 says the researcher role appears nowhere in the guard. Line 263 forbids a comparison of `requested_by` and `approved_by`.
  - These read the ORIGINAL file `20261210030000_sec_m5_drafts_guard.sql` (line 25), which is applied and never edited. A NEW migration that replaces the function therefore does NOT break these. They would break only if someone edited the old file.
- `tests/security/sql-policies-cr015-followup.test.ts:237-245` reads the follow-up guard file (`20261215130000`) and pins `parseDraftGuardSpec(sec)` equal to the M5 spec, plus the text "only an active reviewer or admin of the organization can approve a draft" and the Germany text. Same reasoning: a new migration file does not break it.
- `tests/security/rls-m5.test.ts` (live, needs credentials):
  - `:247-249` refuses approval with no time, by a Researcher, and by a member of another organization.
  - `:255` allows self-approval by a dual-role person.
  - `:214` refuses DRAFT_READY to EXPORTED.
  - `:300` refuses a text change in the approving statement.
  - `:439` asserts HTTP responses never contain the keys `requested_by`, `approved_by`, `consent_confirmed_by` or `rejected_by`. A DraftView field about autopilot approval must not use those key names.
  - These stay true for person approvals. They will need extra cases for the new path.
- `tests/security/safety-scan-m5.test.ts:90` has a fixture with the text "there is no approveAll and no autoApprove: a person approves one draft at a time". It is a scan fixture, not a rule.
- `tests/acceptance/M5-AC29.test.ts:117`, `tests/security/rls-m5.test.ts:229` and `tests/acceptance/CR014-PS16.test.ts:146` assert no draft is SENT. F1 keeps this true.
- `tests/security/cr014-threats.test.ts:273` limits the keys of persona audit details to `ALLOWED_KEYS`. It says to extend it "only after a human review". New audit details on a persona-related action need that.
- `tests/security/sql-policies-cr016.test.ts` pins the CR-016 guard text word for word (for example `:418` `v_nullable`, `:224` and `:233` the foreign keys of `linkedin_tasks`). Those test the old files. A new migration is safe as long as the old files are not edited.
- Docs that say "no auto-approve" (to be superseded for Autopilot only, per the kickoff): `project-docs/m5-kickoff.md` decision 13, PRD principles P1 and P7, `README.md` acceptance section for M5, `tests/acceptance/README.md:446`.
- UI text asserted by `components/approvals/approvals.test.tsx:105,340,417`: "no send button and no bulk button", "no checkbox, no select-all, no bulk button", "There is no bulk approve". The Approvals screen keeps all of these. A "Held by the automatic check" list must not add a checkbox or a bulk button.

## 11. Database changes needed (what, which guard text, why)

All in NEW migration files. Applied files are never edited (the files say so). All "NOT APPLIED until the owner says yes".

1. **Replace `private.m5_check_drafts()`**. `create or replace`, same name and signature, so trigger `drafts_m5_guard` stays. Restate `revoke all on function ... from public, anon, authenticated` and the trigger, as the CR-015 follow-up guard file does (`20261215130000`).
   - Rule at lines 174-176: change to refuse only when `approved_at is null`, or when `approved_by is null` and `approved_via` is not `'autopilot'`.
   - Rule at lines 177-184 (reviewer or admin membership): skip when `approved_via = 'autopilot'`. For a person, keep the exact text.
   - Rule at lines 185-190 (DE consent): for `approved_via = 'autopilot'` AND a company in DE, refuse. This keeps Germany excluded (the kickoff proposes it). Do NOT exempt autopilot from consent.
   - Add: `approved_via` is only 'person' or 'autopilot'. It is set only together with the move into APPROVED, and immutable afterwards, until a revoke clears it.
   - Add: `approved_via = 'autopilot'` needs `validator_result.passed` true (already needed for DRAFT_READY) and the gate record (see item 2).
   - Add the new messages as fixed sentences with only `v_field`, `v_new_state`, `v_old_state` as arguments, with errcode 23514, no row values. `sql-policies-m5.test.ts:301-313` shows this convention, though it reads the old file.
   - Use `to_jsonb(new)` and `to_jsonb(old)`, never `new.x` (convention at `sql-policies-m5.test.ts:116-120`). The body must only name `public.<table>` with the schema because `search_path` is empty.
2. **New nullable columns on `drafts`**:
   - `approved_via text`.
   - Optionally `autopilot_gate jsonb` (the persona version, band, overall, validator ids at the time, org minimum band). This lets the guard check the numbers at 75 and the band in SQL, not only in code. The persona result lives in `draft_persona_scores`. The guard could read the latest READY row for the draft version by id.
   - The `drafts` grants stay service-role only. No policy may be added (`sql-policies-m5.test.ts:77-101`).
3. **Autopilot settings and caps** (new table, for example `autopilot_settings`, one row per org):
   - `enabled` default false, `paused`, `pause_reason`, `kill_switch`, `min_band` default HIGH, per-day limits, `updated_by` nullable.
   - Needs RLS on in the same migration (S7), no policy and no grant to anon or authenticated (S8, S10), and a guard trigger for "off by default".
   - A DB check that a row in `drafts` with `approved_via='autopilot'` has an enabled, unpaused, un-killed settings row for the same org.
   - The settings write route would be Admin-only with typed confirmation (kickoff).
4. **LinkedIn pause reasons**: `linkedin_settings_pause_reason_chk` allows only `MANUAL`, `NEEDS_PERSON`, `REPEATED_FAILURES`. Adding other reasons means a new migration that replaces that check. Alternative: keep Autopilot's pause in its own table and leave the LinkedIn settings alone.
5. **Bell guard** (only if new kinds are added): a new migration replacing the key regex, as `20261216010000_sec_cr016_bell_guard.sql` did for kinds 11 and 12.
6. **Usage counters**: `usage_counters.metric` check allows `'research_runs','drafts','import_rows'`. `'drafts'` is already allowed, so counting drafts needs no change. A new autopilot metric would.
7. **Optional**: an `audit_events.actor_kind text` column. Without it, use `details.actor_kind`.
8. **Not needed** (verified nullable and unguarded for actor): `linkedin_tasks.queued_by`, `outreach_messages.sent_by`, `drafts.requested_by`, `draft_persona_scores.requested_by`, `discovery_runs.created_by`, `audit_events.actor`, `linkedin_settings.updated_by`.
9. **Needed later, not F1**: `outreach_messages.outcome_by` is required with an outcome (guard lines 582-586), so F3 and F4 need a relaxation or a system outcome marker.

## 12. Smallest safe design (12 bullets)

1. One shared inner function per step taking `actor: {kind:"person", userId, roles} | {kind:"autopilot", orgId}`. The existing routes build the "person" actor from `SessionContext` and are unchanged. An autopilot actor writes `null` for `created_by`, `requested_by`, `approved_by`, `queued_by`, `sent_by`, and audits with `actor: null` plus `details.actor_kind: "autopilot"`.
2. Put the system approver in `lib/server/draft-autopilot.ts`. That path matches `MAY_APPROVE` (`tests/security/drafts-m5.test.ts` C) and S18 identifiers, so no scan or test needs to be loosened. Name it for what it does, for example `releaseDraftByAutopilot`, never `autoApprove*`. It is the only caller of a null-approver transition.
3. New audit actions go in a separate `AUTOPILOT_AUDIT_ACTIONS` list, not in `M5_AUDIT_ACTIONS` (which bans the word AUTO). Detail keys are ids and counts only.
4. New routes live under `app/api/autopilot/**` (settings, pause, status, and a secret-protected tick). No segment may contain `approv`, `send`, `deliver`, `dispatch`, `outreach`, `bulk`, `batch`, `mass` or `mail`. Nothing goes under `app/api/drafts/**` or `app/api/companies/[id]/drafts/**` (closed list in `tests/support/m5.ts:864-882`).
5. The tick: pg_cron to pg_net to a secret-protected Edge Function or route, copying the research worker pattern (`20261126020000_ai_m3_research_queue.sql:157`, `supabase/functions/research-company/index.ts`). One org-step per call, with its own per-day limits, and a kill switch read first.
6. One migration replaces `private.m5_check_drafts()`. It adds `approved_via` and allows a null `approved_by` ONLY for `approved_via='autopilot'`, with the autopilot settings row enabled, unpaused and not killed, and the validator result passed. It relaxes the APPROVED and EXPORTED approver rule for that value only. It keeps DE refused for autopilot, keeps the text freeze and the SENT ban, and keeps the person path exactly as it is.
7. The automatic gate is a pure function in `lib/domain/draft-gate.ts` (name starting `draft-`): settings state, V1 to V6 (V7 for follow-ups), the persona result READY for THIS version with band at least the minimum and overall at least 75 and lowest at least 60 (from `PERSONA_BAND_THRESHOLDS`), company status and holds, contact not unsubscribed, the 90-day re-request block, and the caps. Anything but READY means wait or hold, never approve. A failed gate records "Held by the automatic check" with fixed reason codes.
8. Counters to build: the monthly `drafts` usage increment and check (200), the per-company automatic rewrite count (2), and the autopilot daily limits. Today none of the first two is enforced.
9. Reuse the existing companion checks for queueing (`requireRunning`, `requireOpenCompany`, `queueDraftProblem`). Add `autopilot.enabled and not paused` and a contact requirement. F2 (finding contacts) is a dependency, so F1 auto-queue works only for companies that already have a saved contact.
10. Notices: reuse `discovery_*`, `linkedin_needs_person` and `follow_up_due` where they fit. A "held by the automatic check" notice and a daily summary need new kinds in `lib/contracts/notifications.ts`, the domain and store mappings, `shell-notifications.ts`, and a new migration replacing the bell key regex. The actor is `ActorKind` "automatic", already existing.
11. Autopilot pause and kill switch: store them in the autopilot settings table, not in `linkedin_settings` (its pause reasons are a closed CHECK list). Companion failures already audit with a null actor.
12. Keep the human path and tests intact. Default OFF means `M5-AC23`, `M5-AC67`, `drafts-m5` A and B all stay true. Replace only: the header and doc comments that say "nothing approves by itself" (`draft-service.ts` header, the `approveDraft` doc, `app/api/drafts/[id]/approve/route.ts:10`), the M5-AC67 and M5-AC23 headers, and add new tests for the Autopilot-ON path and for the new guard text, plus a new SQL test file for the new migration.

## 13. What could not be verified

- The exact assertions of `tests/security/sql-policies-cr015.test.ts` beyond lines 58-68 and 175-178, `sql-policies-cr015-campaigns.test.ts`, `cr014-sql-guard.test.ts`, `sql-policies-cr012.test.ts`, `sql-policies-cr015-bell.test.ts`, `sql-policies-cr016-bell.test.ts`, `tests/security/safety-scan-m5.test.ts` (only line 90 seen), `tests/acceptance/CR015-*` and `CR016-*`. They probably pin guard texts. Whether any test picks "the latest definition" of `m5_check_drafts` (for example through `guardFunctionSql` in `lib/security/draft-guard.ts`) was not checked.
- Whether tests enumerate EVERY `app/api` route for `requireRole` or `handle` usage (`tests/security/routes-m3.test.ts`, `routes-m4.test.ts`). A secret-protected tick route might need an allow-list line.
- The exact line numbers in `20261215130000_sec_cr015_followup_guard.sql` (174-190) and `20261215170000_sec_cr016_linkedin_guard.sql` (299-436, 485-595) are from earlier reads. I did not re-read them after the context summary.
- How `DraftView` exposes the approver to the UI (I did not read it). `tests/security/rls-m5.test.ts:439` forbids the user-id key names in responses.
- Campaign bodies (`lib/server/campaign-service.ts` functions) and the two campaign migrations (`20261215070000_be_cr015_campaigns.sql`, `20261215090000_sec_cr015_campaigns_guard.sql`). The "campaigns gate nothing" statement rests on the callers listed in section 8.
- `lib/server/linkedin-home-service.ts`, `lib/server/dashboard-service.ts` and `app/api/dashboard/*`, so I cannot say what a Home daily-summary card needs.
- The `audit_events` append-only trigger text in `20261124030300_sec_m1_audit_append_only.sql`, so I cannot confirm that `add column actor_kind` passes it. I expect it does.
- The founder's written approval file in `project-docs/cr018/`, the Germany exclusion decision, and AC-AP-1..15 beyond their titles in `project-docs/cr018-kickoff.md`.
- Nothing was run. No test, scan or SQL was executed, so every statement above is from reading the code and the test text.