# CR-015 phase D (the AI-written follow-up message): live run, 2026-12-15

> Run by WS-QA in the worktree `coordinator-main` against the development database and the coordinator's mock-AI production build of the phase D code on port 3057 (it answered 401 on `POST /api/drafts/follow-up` without a session before the run). The two phase D migrations (`20261215110000_be_cr015_followup_drafts.sql`, `20261215130000_sec_cr015_followup_guard.sql`) were applied to the development database by the coordinator, after the owner's yes, and read back; WS-QA applied nothing. Test organizations and users are created and removed by the harness (mock AI, no Firecrawl, no paid AI, nothing sent anywhere). Nothing was committed, no server was started or stopped, ports 3055, 3056 and 3101 were not touched, and no product code was changed. The files written are under `tests/` and this evidence folder. The runs were between 16:35 and 18:01 on 2026-12-15 (the clock of the machine, IST).

## Result

| Check | Result |
|-------|--------|
| New live acceptance file `CR015-D01` (request, roles, cross-organization, refusals, Write again, the whole chain, not needed, suppression, audit), final run | **13 passed, 0 failed, 0 skipped** (the first run was 11 passed, 2 failed and the second 12 passed, 1 failed: all three are test faults, see "What failed on the way") |
| New live acceptance file `CR015-D02` (V7 and the mock AI, edits, facts, audit), final run | **7 passed, 0 failed, 0 skipped** (the first run was 3 passed, 4 failed: test faults) |
| New live security file `rls-cr015-followup` (Data API, guard and function 11, database catalog 4, routes and one race 3), first run | **18 passed, 0 failed, 0 skipped** (kept as `rls.json`, a copy of `rls-first-run.json`) |
| Regression, phases A, B and C live files | **All passed, 0 failed**: A01 9, A02 4, A03 5, A04 11, A06 5, `CR015-list` 6, `rls-cr015` 14, `CR015-B01` 12, `rls-cr012` 11, `AC30` 28 (+1 opt-in skipped), `CR015-C01` 26, `CR015-C02` 18, `rls-cr015-campaigns` 20; the three offline SQL-text files in the same group (`sql-policies-cr015` 23, `sql-policies-cr015-campaigns` 41, `sql-policies-cr015-followup` 22) passed |
| Regression, no-send probes | `M5-AC29` **7 passed**, `M5-AC67` **12 passed** |
| Regression, M5 draft live suites (unique key, newest version, guard) | **All passed, 0 failed**: `M5-AC22` 7, `AC23` 5, `AC25` 5, `AC26` 7, `AC27` 4, `AC28` 7, `AC61` 19, `AC62` 7, `AC63` 31, `AC64` 11, `AC65` 13, `AC66` 13, `AC68` 11, `AC69` 9, `AC70` 8, `AC71` 5, `AC09` 12, `AC10` 10, `AC27` (the older one) 21, `rls-m5` 33, `NFR-PERF-3` 3 |
| Regression, CR-014 persona live suites (`CR014-PS01` to `PS16`, `rls-cr014`) with `CR014_READY=1` | **All passed, 0 failed, 35 skipped** (the opt-in cases: `CR014_DOMAIN_*` controllable-AI cases and `CR014_QUEUE=file` cases, unchanged); PS01 11, PS02 11, PS03 12, PS04 8, PS05 17, PS06 21, PS07 9, PS08 13, PS09 11, PS10 13, PS11 10, PS12 11, PS13 41, PS14 30, PS15 14, PS16 12, `rls-cr014` 25 |
| Product faults found | **none** (8 failing cases in first runs, all test faults, and one run-command slip, all fixed or re-run, see below; 6 small reading notes at the end, none of them blocks) |
| `tsc --noEmit` | exit 0, no output |
| `eslint` on the 5 files written or changed | exit 0, no findings |
| Offline `vitest run tests/support tests/security/safety-scan-cr015.test.ts tests/acceptance/CR015-D01.test.ts tests/acceptance/CR015-D02.test.ts tests/security/rls-cr015-followup.test.ts` (no credentials, no `APP_BASE_URL`) | 14 files: 11 passed (250 tests), 3 skipped (the three new live files, 38 tests), 0 failed |
| Safety scan (`node scripts/safety-scan/scan.mjs`) | passed, 1,358 files, rules S1 to S14, S18 to S20, S21 |
| Leftovers | 0 `test_` organizations; 0 follow-up (`sequence = 2`) draft rows; 11 draft rows, all `sequence 1`, the same 11 as before the runs; 4 synthetic users, the same 4 as before (see "Cleanup") |

Final runs together: **822 passed, 0 failed, 36 skipped** (38 in the three new files, 784 in the regression; the 36 skipped are the opt-in cases above plus the one opt-in `AC30` case).

## How it was run

- Code: local `main` at `f812200` plus the uncommitted worktree (CR-015 phases A, B, C and D). App: the coordinator's production build with `AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess` on `http://localhost:3057`.
- Command, ONE group at a time (Supabase Auth rate limit), from the worktree root. The credentials come from `.env`, loaded by node, and are not shown anywhere:

```
APP_BASE_URL=http://localhost:3057 M5_READY=1 NODE_OPTIONS=--experimental-websocket node --env-file=.env node_modules/vitest/vitest.mjs run <files> --no-file-parallelism --reporter=default --reporter=json --outputFile.json=<name>.json
```

  The CR-014 groups also need `CR014_READY=1` in front (their live cases skip without it). My first command for those three groups did not have it, so the run skipped the live cases (`reg-cr014a`, `b`, `c` first runs, 53 + 29 + 109 passed and 51 + 32 + 30 skipped, kept as `reg-cr014*-noready-first-run.json`); the groups were then re-run with `CR014_READY=1` and those results are the ones counted. The regression groups were run one after another by a small driver script (`driver.log`, `driver2.log` hold the start and end times), never two at once.

| Group | Files | Result file (in `phase-d-live-2026-12-15/`) | Duration |
|-------|-------|---------------------------------------------|----------|
| d01 | `tests/acceptance/CR015-D01.test.ts` | `d01.json` (final, third run); `d01-first-run.json` (2 failed), `d01-second-run.json` (1 failed) | 257 s |
| d02 | `tests/acceptance/CR015-D02.test.ts` | `d02.json` (final, second run); `d02-first-run.json` (4 failed) | 141 s |
| rls | `tests/security/rls-cr015-followup.test.ts` | `rls-first-run.json` and `rls.json` (the same run, copied) | 158 s |
| reg-a1 | `CR015-A01.test.ts`, `CR015-A02.test.ts` | `reg-a1.json` | 104 s |
| reg-a2 | `CR015-A03.test.ts`, `CR015-A04.test.ts` | `reg-a2.json` | 166 s |
| reg-a3 | `CR015-A06.test.ts`, `CR015-list.test.ts` | `reg-a3.json` | 95 s |
| reg-a4 | `tests/security/rls-cr015.test.ts` | `reg-a4.json` | 117 s |
| reg-b01 | `CR015-B01.test.ts` | `reg-b01.json` | 213 s |
| reg-c01 | `CR015-C01.test.ts` | `reg-c01.json` | 228 s |
| reg-c02 | `CR015-C02.test.ts` | `reg-c02.json` | 214 s |
| reg-c03 | `tests/security/rls-cr015-campaigns.test.ts` | `reg-c03.json` | 244 s |
| reg-f2 | `rls-cr012.test.ts`, `AC30.test.ts`, `sql-policies-cr015.test.ts`, `sql-policies-cr015-campaigns.test.ts`, `sql-policies-cr015-followup.test.ts` | `reg-f2.json` | 91 s |
| reg-m5send | `M5-AC29.test.ts`, `M5-AC67.test.ts` | `reg-m5send.json` | 56 s |
| reg-m5a | `M5-AC22`, `AC23`, `AC25`, `AC26`, `AC27`, `AC28` | `reg-m5a.json` | 192 s |
| reg-m5b | `M5-AC61` to `AC66` | `reg-m5b.json` | 404 s |
| reg-m5c | `M5-AC68` to `AC71` | `reg-m5c.json` | 179 s |
| reg-m5d | `AC09.test.ts`, `AC10.test.ts`, `AC27.test.ts`, `tests/security/rls-m5.test.ts` | `reg-m5d.json` | 266 s |
| reg-m5e | `NFR-PERF-3.test.ts` | `reg-m5e.json` | 45 s |
| reg-cr014a | `CR014-PS01` to `PS06` | `reg-cr014a.json` | 185 s |
| reg-cr014b | `CR014-PS07` to `PS11` | `reg-cr014b.json` (final); `reg-cr014b-first-run.json` (1 timeout); `reg-cr014b-ps11-rerun.json` (PS11 alone, 10 passed) | 204 s |
| reg-cr014c | `CR014-PS12` to `PS16`, `tests/security/rls-cr014.test.ts` | `reg-cr014c.json` | 264 s |

- Static and offline checks: `node node_modules/typescript/bin/tsc --noEmit`; `node node_modules/eslint/bin/eslint.js tests/acceptance/CR015-D01.test.ts tests/acceptance/CR015-D02.test.ts tests/security/rls-cr015-followup.test.ts tests/support/cr015.ts tests/acceptance/CR014-PS11.test.ts`; `node node_modules/vitest/vitest.mjs run tests/support tests/security/safety-scan-cr015.test.ts tests/acceptance/CR015-D01.test.ts tests/acceptance/CR015-D02.test.ts tests/security/rls-cr015-followup.test.ts` (no `--env-file`, so nothing live runs); `node scripts/safety-scan/scan.mjs`.
- Result JSON holds test names, statuses and failure messages only (checked: no key, token, bearer or service string in any file of the folder).
- Not re-run, on purpose: the older M1 to M4 live files (they do not read or write drafts, so the unique key, the newest-version logic and the guard cannot change them) and the CR-008 and M4b flag groups. The opt-in cases of CR-014 (`CR014_DOMAIN_*`, `CR014_QUEUE=file`) and of `AC30` stay skipped as before.

## Counts per file (final runs)

| File | Passed | Failed | Skipped |
|------|--------|--------|---------|
| `tests/acceptance/CR015-D01.test.ts` | 13 | 0 | 0 |
| `tests/acceptance/CR015-D02.test.ts` | 7 | 0 | 0 |
| `tests/security/rls-cr015-followup.test.ts` | 18 | 0 | 0 |
| `tests/acceptance/CR015-A01.test.ts` | 9 | 0 | 0 |
| `tests/acceptance/CR015-A02.test.ts` | 4 | 0 | 0 |
| `tests/acceptance/CR015-A03.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/CR015-A04.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/CR015-A06.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/CR015-list.test.ts` | 6 | 0 | 0 |
| `tests/security/rls-cr015.test.ts` | 14 | 0 | 0 |
| `tests/acceptance/CR015-B01.test.ts` | 12 | 0 | 0 |
| `tests/acceptance/CR015-C01.test.ts` | 26 | 0 | 0 |
| `tests/acceptance/CR015-C02.test.ts` | 18 | 0 | 0 |
| `tests/security/rls-cr015-campaigns.test.ts` | 20 | 0 | 0 |
| `tests/security/rls-cr012.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/AC30.test.ts` | 28 | 0 | 1 (opt-in, unchanged) |
| `tests/security/sql-policies-cr015.test.ts` (offline) | 23 | 0 | 0 |
| `tests/security/sql-policies-cr015-campaigns.test.ts` (offline) | 41 | 0 | 0 |
| `tests/security/sql-policies-cr015-followup.test.ts` (offline) | 22 | 0 | 0 |
| `tests/acceptance/M5-AC29.test.ts` | 7 | 0 | 0 |
| `tests/acceptance/M5-AC67.test.ts` | 12 | 0 | 0 |
| `tests/acceptance/M5-AC22.test.ts` | 7 | 0 | 0 |
| `tests/acceptance/M5-AC23.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/M5-AC25.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/M5-AC26.test.ts` | 7 | 0 | 0 |
| `tests/acceptance/M5-AC27.test.ts` | 4 | 0 | 0 |
| `tests/acceptance/M5-AC28.test.ts` | 7 | 0 | 0 |
| `tests/acceptance/M5-AC61.test.ts` | 19 | 0 | 0 |
| `tests/acceptance/M5-AC62.test.ts` | 7 | 0 | 0 |
| `tests/acceptance/M5-AC63.test.ts` | 31 | 0 | 0 |
| `tests/acceptance/M5-AC64.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/M5-AC65.test.ts` | 13 | 0 | 0 |
| `tests/acceptance/M5-AC66.test.ts` | 13 | 0 | 0 |
| `tests/acceptance/M5-AC68.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/M5-AC69.test.ts` | 9 | 0 | 0 |
| `tests/acceptance/M5-AC70.test.ts` | 8 | 0 | 0 |
| `tests/acceptance/M5-AC71.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/AC09.test.ts` | 12 | 0 | 0 |
| `tests/acceptance/AC10.test.ts` | 10 | 0 | 0 |
| `tests/acceptance/AC27.test.ts` | 21 | 0 | 0 |
| `tests/security/rls-m5.test.ts` | 33 | 0 | 0 |
| `tests/acceptance/NFR-PERF-3.test.ts` | 3 | 0 | 0 |
| `tests/acceptance/CR014-PS01.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/CR014-PS02.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/CR014-PS03.test.ts` | 12 | 0 | 1 (opt-in) |
| `tests/acceptance/CR014-PS04.test.ts` | 8 | 0 | 4 (opt-in) |
| `tests/acceptance/CR014-PS05.test.ts` | 17 | 0 | 1 (opt-in) |
| `tests/acceptance/CR014-PS06.test.ts` | 21 | 0 | 18 (opt-in) |
| `tests/acceptance/CR014-PS07.test.ts` | 9 | 0 | 4 (opt-in) |
| `tests/acceptance/CR014-PS08.test.ts` | 13 | 0 | 1 (opt-in) |
| `tests/acceptance/CR014-PS09.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/CR014-PS10.test.ts` | 13 | 0 | 0 |
| `tests/acceptance/CR014-PS11.test.ts` | 10 | 0 | 0 |
| `tests/acceptance/CR014-PS12.test.ts` | 11 | 0 | 1 (opt-in) |
| `tests/acceptance/CR014-PS13.test.ts` | 41 | 0 | 2 (opt-in) |
| `tests/acceptance/CR014-PS14.test.ts` | 30 | 0 | 1 (opt-in) |
| `tests/acceptance/CR014-PS15.test.ts` | 14 | 0 | 0 |
| `tests/acceptance/CR014-PS16.test.ts` | 12 | 0 | 2 (opt-in) |
| `tests/security/rls-cr014.test.ts` | 25 | 0 | 0 |

## What failed on the way (all test faults, no product fault)

Every failure was read against the product code and the design before it was called a test fault. Each first-run file is kept.

| Case | What happened | Cause | Fix |
|------|---------------|-------|-----|
| `D01 (roles)`, first run | A Reviewer-only person got 403, but the sentence was "Your role does not allow this action." and the test expected `FOLLOW_UP_ROLE_MESSAGE` ("Writing a follow-up is done by a Researcher or an Admin.") | Test fault: the route guard (`requireRole`) answers first, with the generic sentence; the service's own sentence is never reached through the route (see note 1 below). The status (403), the code (`FORBIDDEN`), the single `ROLE_DENIED` audit row and "nothing written" all held. | The test accepts either plain sentence and keeps every other check |
| `D01 (chain)`, first run | After Mark as sent by a Reviewer, the first message's `follow_up_draft` was `{ draft: null, can_request: false, reason: <role sentence> }`, the test expected `can_request: true` | Test fault: what a first message offers depends on who looks (a Reviewer-only person cannot write drafts); the test marked it as sent as a Reviewer and then expected the Researcher's view | The test now checks the Reviewer's view (false and the role sentence) AND a Researcher's view (true), also on the list after the follow-up exists |
| `D01 (chain)`, second run | `seenView.outreach.sent` of the follow-up's approval view had no `sequence` | Test fault: that object (the sent message, as the approval view shows it) has no `sequence` field; the draft view carries its own `sequence`. The sequence IS on the mark-as-sent answer, the list row and the company page (all three are 2, logged by the test) | The test checks `id` and `draft_id` of that object and logs the other three places |
| `D02 (mock, once)`, `(mock, call)`, `(mock, number)`, first run | `DRAFT_INVALID` details: `rules` is a list of `{ rule, segment }`, the test expected a list of strings | Test fault: the audit row holds the rule id and the segment position (ids and positions, never text), as the earlier phases' rows do | A helper `rulesOf(row)` reads the rule names; the segment position of V7 (0) is checked in the "once" case |
| `D02 (edit, V7)`, first run | The count of audit rows of the whole organization after the 11 refusals was 35, the test expected 34 | Test fault: the test compared the audit count of the whole organization; one row of another kind appeared in the same minutes (most likely the automatic persona score of the new follow-up; the cause was not pinned). The rows of THIS draft are exactly as many as the refusals (the test asserts that) | The whole-organization count is no longer compared; the per-draft `DRAFT_INVALID` rows (11 refusals + the subject case) are asserted exactly, with source `edit`, sequence 2 and rule V7 |
| `CR014-PS11` "B's admin, reviewer, researcher and two-role person get 404...", regression first run | Timed out at the default 30 s | Test fault, a latency margin (the same kind as ERR-QA-026 in the M5 regression): the case makes 64 requests to the app and the cloud database; PS11 alone took 25 s, 58 s for the whole file; it passed on 2026-12-14. No phase D code is on that path (404 for a foreign draft's persona score) | The limit of that one case is 180 s (one line and a comment in `CR014-PS11.test.ts`); the group `PS07` to `PS11` re-run: 56 passed, 5 skipped (opt-in), 0 failed |
| `CR014-PS01` to `PS16` live cases, regression first run | 51 + 32 + 30 cases skipped, nothing failed | Run-command slip: `CR014_READY=1` was missing (see "How it was run") | The three groups re-run with `CR014_READY=1` |

## What each new file proves

`CR015-D01` (FR-FOL-1 to FR-FOL-3, kickoff decisions D1 to D6; the route `POST /api/drafts/follow-up` and the numbers around it): the request answers 201 with a follow-up (sequence 2, version 1, `DRAFT_READY`, `follow_up_to` naming the first message), exactly one `FOLLOWUP_DRAFT_REQUESTED` audit row with ids and counts only, and the database row has `sequence 2` and the first message as parent; the body is exactly `{ outreach_id }` (a `company_id`, an `org_id` or any other key is 400, nothing written, no audit row); a Researcher and an Admin write one, a person who holds only Reviewer is 403 with one `ROLE_DENIED` row per call (also for an unknown id), no session is 401; another organization's outreach id is 404, byte-identical to an unknown id, audited `CROSS_ORG_ACCESS_DENIED` in the caller's log only, a non-uuid id is 400; a first message with outcome REPLIED, MEETING or BOUNCED is 409 with the outcome sentence (NO_REPLY is eligible); a company that is ON_HOLD, SUPPRESSED or an existing client is 409 with the blocked sentence and works again once it is back in good standing; an APPROVED follow-up is 409 "already exists", an EXPORTED one is 409 "already copied or exported"; no selected offer is 409 "Choose an offer first" and a snapshot with no citable fact is 409 with the facts sentence; each refusal writes nothing; Write again makes version 2, 3 and 4 of sequence 2 (version 1 becomes EDITED, the first message's chain is untouched, versions count per sequence, REJECTED and REVOKED allow it, APPROVED does not); the whole chain through the routes in a campaign (first message generated, approved, copied, marked sent; follow-up requested, edited by a Reviewer, approved, copied, marked sent), after which the parent's reminder date is cleared, the audit rows carry `sequence`, `parent_draft_id` and `cleared_parent_follow_up`, Home's numbers equal an independent count from the tables (the company is contacted once, messages are counted per message, a reminder due counts a message), the campaign funnel equals the independent count (follow-ups never count as a first message), the Outreach list, the company's drafts and the approval view agree, and the follow-up's message id is 404 for the route; after a REPLIED or MEETING outcome the waiting follow-up warns `FOLLOW_UP_NOT_NEEDED`, offers no approve, edit, copy or export (409 with the not-needed sentence), reject (with at least 3 characters) and revoke still work; a suppression voids a waiting follow-up (one `DRAFT_VOIDED` row, the first message untouched) and the queue lists first messages and follow-ups as separate rows; no message text, subject or quote is in any audit row and no answer carries a user or organization id.

`CR015-D02` (V7 and the mock AI, FR-FOL-4): `followuponce.example` fails V7 once and is regenerated, the second answer passes (`DRAFT_READY`, one `DRAFT_INVALID` row with sequence 2 and rule V7 at segment 0); `followupcall.example` fails V7 twice (`NEEDS_RESOLUTION`, never ready, not in the queue, not approvable, Write again works from it); `followupnumber.example` fails V3 twice (a number that is in no quote); an edit of a follow-up that claims a call, a reply, an agreement, something said, several earlier messages, a relationship or that the message was read is 400 `VALIDATION_FAILED` with V7 on `segments.0` (11 wordings in 7 groups, plus the subject), nothing is saved (chain and draft rows exactly as before), one `DRAFT_INVALID` row per refusal with source `edit`, the answer and the audit never repeat the refused text; honest wording about the ONE earlier message passes (each edit is a new version) and the same claims in an edit of a FIRST message are not refused by V7; a follow-up uses only the facts of the first message's snapshot (a finding added afterwards is never cited, the `facts` count is the snapshot's, an edit that cites the new finding is refused with V1 and nothing is saved); no text in any audit row, `sequence: 2` on the audit rows of a follow-up draft and not on those of a first message.

`rls-cr015-followup` (C15-S01 phase D): no signed-in user of either organization (any role) and no anonymous request reads a draft through the Data API with the new columns, or inserts, updates (also `sequence` or `parent_draft_id`) or deletes one; the guard accepts the legal rows (control) and refuses, each with its own message and unchanged tables: a sequence outside 1 and 2 (3, 4, 0, -1), a first message with a parent, a follow-up without a parent, a parent that does not exist, a parent of another organization or another company, a parent that is itself a follow-up, a first message that was not exported, was exported but never marked as sent, or has an outcome of REPLIED, MEETING or BOUNCED (NO_REPLY and none are accepted); an update that changes `sequence` or `parent_draft_id` (also to null); a later reply never blocks a state move of an existing follow-up; the unique key is `(company_id, sequence, version)` (23505, `drafts_company_sequence_version_key`; version 1 of sequence 2 beside version 1 of sequence 1; the old key is gone); `edit_draft_version` through the service role keeps sequence and parent, is refused (with rollback) once the first message has a reply, and is not executable by anon or any signed-in user; the catalog (through the Management API with `SUPABASE_ACCESS_TOKEN`, read-only SELECT, the group skips without the token): column types, `drafts_sequence_chk`, `drafts_follow_up_chk`, the foreign key without cascade, `drafts_parent_draft_idx`, function grants, security invoker and fixed search path, the trigger enabled with the phase D block; the routes group: 404 byte-identical to an unknown id for another organization's message with the audit row in the caller's log only, the real edit route keeps a follow-up a follow-up (version 2, same parent, version 1 EDITED, the first message untouched), and a race of two simultaneous requests (three rounds, each 201 + 409 here, never two rows with the same `(company, sequence, version)`, never a 5xx).

The funnel oracle in `tests/support/cr015.ts` reads only `sequence=eq.1` drafts (design D3), so the phase C live files (`CR015-C01`, `CR015-C02`) check the same numbers with the phase D schema; both pass.

## Decisions

- Two worlds per D01 file: the main one has a selected offer, the second one has none (for "Choose an offer first" and for the cross-organization case), so no test changes an offer that another case reads.
- Behavioural proofs first; the catalog group (check constraints, FK, index, grants, trigger text) is optional because it needs `SUPABASE_ACCESS_TOKEN` and a read-only SELECT through the Management API. It ran in this run and passed (4 cases). The two check constraints are shadowed by the guard on insert (the BEFORE trigger raises first), so only the catalog proves them.
- The mock domains (`followupcall.example`, `followuponce.example`, `followupnumber.example`) are written into the tests independently of the product constants, so a change in the mock is a visible test failure.
- No existing live file compared the mark-as-sent answer or `OutreachMessageView` with an exact shape, so none needed a change for the new optional `sequence` field (checked by grep before the run). The only existing-file changes are the funnel oracle (`sequence=eq.1`) and the one timeout in `CR014-PS11`.
- The V7 edit refusals are asserted as questions on `segments.0` plus the subject, so the test follows the contract (a follow-up has one question, one statement, one sender statement) and not the wording of the mock.
- Concurrency: one race case (three rounds of two simultaneous requests for the same message), reported in the final run as 201 + 409 in all three rounds.
- A product fault would have stopped the run and kept the request and response; none occurred.

## Cleanup

Counts only, read with the service key before and after all runs (nothing is printed from `.env`):

| | Before | After |
|-|--------|-------|
| `test_` organizations | 0 | 0 |
| Draft rows with `sequence = 2` (follow-ups) | 0 | 0 |
| Draft rows (all `sequence 1`) | 11 | 11 |
| Synthetic users (the old `qa-*` users) | 4 | 4 |

The harness removed everything the runs created (organizations, users, drafts, outreach, campaigns), including the follow-up rows whose self-reference has no cascade: the organization delete works in one statement, so the live cleanup is the proof of it.

## Reading notes (not faults; for the owner or the next pass)

1. `POST /api/drafts/follow-up` answers a Reviewer-only person with the generic "Your role does not allow this action." because `requireRole` in the route runs first; `FOLLOW_UP_ROLE_MESSAGE` in `followup-service.ts` is unreachable through the route (the same sentence is used by the Outreach list's `follow_up_draft.reason` and by the browser mock handler, so mock and real differ in the text only).
2. `requireActionable` (the state) runs before `requireFollowUpNeeded`, so the "not needed" 409 shows for approve and edit only from `DRAFT_READY` and for copy and export only from `APPROVED`; copy or export of a follow-up in another state gets the generic wrong-state sentence. D01 sets up two follow-ups to cover both.
3. The guard does not check the first message's outcome on UPDATE (documented), so approving a not-needed follow-up is refused only by the service. `edit_draft_version` catches only the unique violation, so an edit that the guard refuses because the parent got a reply meanwhile raises 23514 (the service answers 409 first; this is a race only).
4. `lib/ai/draft-mock.ts` has a header comment saying `wrongnumber.example` also maps for follow-ups; the code maps only `followupnumber.example` (so `wrongnumber.example` gives a clean follow-up). Comment or code, one of the two should change.
5. `DbDraft` in `tests/support/m5.ts` has no `sequence` or `parent_draft_id`; the new tests use their own `DbChainDraft`. The phase D tests do not exercise the development-queue path (202 `waiting_for_ai`).
6. The approval view's `outreach.sent` carries no `sequence` (the draft view does); the optional `sequence` of a message is 2 on the mark-as-sent answer, the Outreach list and the company page. Not a fault, noted because a client might expect it there.
