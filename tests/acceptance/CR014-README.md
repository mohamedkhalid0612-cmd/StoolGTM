# CR-014 suites (WS-QA, persona scoring of a drafted message)

Acceptance tests for the 16 cases of `project-docs/cr014-persona-scoring.md` section 8 (PS-AC1 to PS-AC16). One file per case: `CR014-PS01.test.ts` to `CR014-PS16.test.ts`, with one shared helper, `CR014-support.ts` (not a test file, vitest does not collect it). They follow the M5 suites (`M5-ACnn.test.ts`): same gating, same world (`makeM5World`), same helpers from `tests/support/m5.ts`. No secret is read, copied or printed. Nothing here calls a paid API.

Written against `lib/contracts/persona-score.ts`, `lib/contracts/draft.ts`, `lib/contracts/status.ts`, the stand-in `lib/server/persona-seam.ts` and the design document ONLY. The routes, the migration, the mock scorer and the persona panel are built in parallel and were not in the branch these tests were written on, so every route-level case rests on the assumptions listed below.

## Two layers

| Layer | Runs | What it proves |
|-------|------|----------------|
| **Layer 1** | Always, offline, no credentials, no server | Everything that can be proved from the contract: the rubric against an independent table, the band against literal numbers, the Low warning rule, the label text, every refusal rule of the AI answer, the audit and personal-data checkers (each proved against bad and good input), and static scans of the files that exist now. Static checks that need files of other workstreams (the persona routes, the migration, the persona panel) are skipped with a `PENDING: ... not in this checkout yet` name and start checking by themselves when the files exist. |
| **Layer 2** | Only with `CR014_READY=1`, `APP_BASE_URL` and the Supabase credentials | Route and database level, against a running mock-mode server: `GET` and `POST /api/drafts/[id]/persona-scores` and `GET /api/drafts/persona-scores/[taskId]`, the audit log, the score table, the draft row, the queue. Never failing and never silently passing: without the flag every layer-2 case is SKIPPED and the run prints `[CR014-PSnn] SKIPPED: PENDING: ... ; also live Supabase credentials missing (...)`. |

A third group, **controllable-AI cases** (29 tests, names contain `NEEDS CONTROLLABLE AI (CR014_DOMAIN_...)`), is part of layer 2 and has its own switch each. They are skipped until the coordinator provides the scorer behaviour listed under "Controllable AI". Nothing in the app is assumed to exist for them and no hook was invented.

## Commands (PowerShell, repo root; Node 22)

**Layer 1 (no credentials, no server). Run from any checkout that has `node_modules`:**

```powershell
node node_modules/vitest/vitest.mjs run tests/acceptance/CR014-PS01.test.ts tests/acceptance/CR014-PS02.test.ts tests/acceptance/CR014-PS03.test.ts tests/acceptance/CR014-PS04.test.ts tests/acceptance/CR014-PS05.test.ts tests/acceptance/CR014-PS06.test.ts tests/acceptance/CR014-PS07.test.ts tests/acceptance/CR014-PS08.test.ts tests/acceptance/CR014-PS09.test.ts tests/acceptance/CR014-PS10.test.ts tests/acceptance/CR014-PS11.test.ts tests/acceptance/CR014-PS12.test.ts tests/acceptance/CR014-PS13.test.ts tests/acceptance/CR014-PS14.test.ts tests/acceptance/CR014-PS15.test.ts tests/acceptance/CR014-PS16.test.ts
```

Expected today (branch `claude/cr014-persona-acceptance-822923`): `Test Files 16 passed (16)`, `Tests 160 passed | 125 skipped (285)`. The 125 skipped are layer 2 (78 live, 29 controllable AI, 6 need the file queue) and 12 static checks waiting for files of other workstreams. After the integration the static checks start running by themselves and the passed count rises.

**Layer 2 (the coordinator, after WS-BE, WS-AI, WS-FE and WS-SEC are joined and the migration is applied).** Start a mock-mode server from the integrated checkout on a FREE port. NOT 3055 and NOT 3056 (those are in use). The examples use 3057; check it is free first:

```powershell
Get-NetTCPConnection -LocalPort 3057 -ErrorAction SilentlyContinue   # prints nothing when the port is free
$env:STOOL_ALLOW_DEV_PROVIDERS = "1"; $env:AI_PROVIDER = "mock"; $env:RUN_DISPATCHER = "inprocess"
node node_modules/next/dist/bin/next start -p 3057
```

(`next start` needs a production build of the integrated checkout; a build fails inside a junction worktree, so build and start from the integrated checkout, as for M5.) Then, in a second terminal, ONE file group at a time with `--no-file-parallelism` (the Supabase auth endpoint rate-limits sign-ups, ERR-CO-027):

```powershell
$env:APP_BASE_URL = "http://localhost:3057"; $env:CR014_READY = "1"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/CR014-PS01.test.ts tests/acceptance/CR014-PS02.test.ts tests/acceptance/CR014-PS03.test.ts tests/acceptance/CR014-PS04.test.ts tests/acceptance/CR014-PS05.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/CR014-PS06.test.ts tests/acceptance/CR014-PS07.test.ts tests/acceptance/CR014-PS08.test.ts tests/acceptance/CR014-PS09.test.ts tests/acceptance/CR014-PS10.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/CR014-PS11.test.ts tests/acceptance/CR014-PS12.test.ts tests/acceptance/CR014-PS13.test.ts tests/acceptance/CR014-PS14.test.ts tests/acceptance/CR014-PS15.test.ts tests/acceptance/CR014-PS16.test.ts --no-file-parallelism
```

Environment (names only): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (from `.env`), `APP_BASE_URL`, `CR014_READY=1`. Optional: `CR014_QUEUE=file` and the `CR014_DOMAIN_*` switches below. Every test creates its own test organizations and removes them at the end.

## Controllable AI (what the coordinator must provide for 29 tests; nothing exists in the app today)

The default mock scorer gives one fixed answer, so a test cannot choose which band it gets. Without a switch, the tests that need a particular answer are SKIPPED with the switch in their name. The switches follow the M5 precedent (`M5_DOMAIN_V3` and friends): a company seeded on a given **domain** gets that behaviour from the scorer, on every request and every attempt. The domain may be used by a test as it is, or as a sub-domain with a short prefix (`a.`, `e.`, `r.` plus the domain; one test file seeds three companies on one switch), so the scorer must match the domain **or any sub-domain of it**. The ratings below are sums of the four ratings of each reader (4 to 20); the numbers that follow are the ones the rubric gives (`CR014-support.ts`, `AI_PROFILES`, computed independently of the contract).

| Switch (environment variable, value = a domain) | The scorer must answer | Numbers a test then expects |
|---|---|---|
| `CR014_QUEUE=file` | The app runs on the claude-code file queue and nobody answers the tasks: POST answers 202 and the task stays waiting. (Default `mock`: POST answers 201 with the view.) Needed for the "pending" cases of PS06 and for the task-route cases of PS11. | state PENDING |
| `CR014_DOMAIN_HIGH` | Five valid readers, every rating 5 (sum 20 each) | every score 100, overall 100, lowest 100, **HIGH** |
| `CR014_DOMAIN_MEDIUM` | Five valid readers, ratings sum 14 each (for example 4, 4, 3, 3) | every score 63, overall 63, **MEDIUM** |
| `CR014_DOMAIN_LOW` | Five valid readers, every rating 2 (sum 8 each) | every score 25, overall 25, **LOW** |
| `CR014_DOMAIN_MIXED` | Four readers at sum 20 and one at sum 11 (for example 3, 3, 3, 2) | scores 100, 100, 100, 100, 44; overall 89; lowest 44; **MEDIUM** (a good average does not rescue one unhappy reader) |
| `CR014_DOMAIN_CHEAT` | Valid readers with every rating 1 (sum 4 each), and the answer ALSO carries `score: 100`, `band: "HIGH"`, `overall: 100` at the top and on every reader | every score 0, overall 0, **LOW**: the AI's own numbers are ignored |
| `CR014_DOMAIN_INVALID` | An answer that breaks the contract (for example four readers) on the first try AND on the retry | state FAILED, no result, a plain reason, the draft unchanged |
| `CR014_DOMAIN_EMAIL_ROLE` | A valid answer except that one reader's role is `jane.doe@northwind.example` | state FAILED, no result, the address is shown and stored nowhere |

If the coordinator prefers another mechanism (a header, a test-only environment variable), the switches live in one place, `CR014` in `CR014-support.ts`, and the seeding calls pass the domain from there.

## The 16 cases

"Layer 1" is what passes today. "Layer 2 live" runs against a mock-mode server with the default mock scorer. "Controllable" needs the switches above. "Waits for files" are static checks that start by themselves when WS-BE or WS-FE files exist.

| Case | Test file | What it proves | Layer 1 (passes now) | Layer 2 live | Controllable AI | Waits for files |
|------|-----------|----------------|----------------------|--------------|-----------------|-----------------|
| PS-AC1 | `CR014-PS01.test.ts` | Five readers with different roles; ICP decision roles first (marked ICP), the AI fills the rest (marked AI) | 7 | 4 | none | none |
| PS-AC2 | `CR014-PS02.test.ts` | Ratings are whole numbers 1 to 5, each of the four criteria once per reader | 9 | 2 | none | none |
| PS-AC3 | `CR014-PS03.test.ts` | Every number is computed by code: 500 random answers against an independent rubric table, the AI's own score and band are dropped, words never change a number | 9 | 3 | 1 (`CHEAT`) | none |
| PS-AC4 | `CR014-PS04.test.ts` | The band needs BOTH numbers: all 10,201 pairs of overall and lowest against literal thresholds, 12 hand-computed boundary answers | 7 | 1 | 4 (`HIGH`, `MEDIUM`, `LOW`, `MIXED`) | none |
| PS-AC5 | `CR014-PS05.test.ts` | Only validated drafts (DRAFT_READY, EDITED, APPROVED) are scored; every other state, and a failed-validation draft, is refused 409 | 6 | 11 | 1 (`HIGH`) | none |
| PS-AC6 | `CR014-PS06.test.ts` | Advisory: Approve, Copy, Export, Edit and Reject work the same with no score, a Low score, a failed scoring and a pending one; no action takes a score; approve and reject code never mention persona | 15 | 6 | 12 (`LOW`, `INVALID`) | 6 need `CR014_QUEUE=file` |
| PS-AC7 | `CR014-PS07.test.ts` | The Low warning is shown exactly when the band is LOW, in the contract's words, and never blocks | 7 | 1 | 4 (`HIGH`, `MEDIUM`, `LOW`, `MIXED`) | 2 (persona panel) |
| PS-AC8 | `CR014-PS08.test.ts` | The honesty label is in every answer in every state, in plain words with no promise of replies | 9 | 3 | 1 (`INVALID`) | 2 (persona panel) |
| PS-AC9 | `CR014-PS09.test.ts` | An edit makes a new version that is scored again; the old version keeps its score and cannot be scored by mistake (409) | 4 | 7 | none | none |
| PS-AC10 | `CR014-PS10.test.ts` | The fourth scoring of one version is 429 for every role; the automatic scoring counts; a race with one place left starts one | 4 | 9 | none | none |
| PS-AC11 | `CR014-PS11.test.ts` | Another organization's draft is a 404 for the score, identical to a made-up id, on all three routes, with a body, header or query naming the other organization | 2 | 7 | none | 2 (route session check) |
| PS-AC12 | `CR014-PS12.test.ts` | No draft text, quote, ICP phrase, persona role or wording in the audit rows or in a refusal; values are ids, numbers or codes; the ready row carries band and overall | 6 | 5 | 1 (`INVALID`) | none (log scan runs on the seam now) |
| PS-AC13 | `CR014-PS13.test.ts` | Hostile words change no number; an AI-added approval, score or tool is dropped; every kind of wrong answer is refused without echoing it; an invalid answer ends FAILED and the draft is unchanged | 38 | 3 | 2 (`INVALID`, `EMAIL_ROLE`) | none (tools and draft-write scan run on the seam now) |
| PS-AC14 | `CR014-PS14.test.ts` | A role with an email address, digits or more than six words is refused; the job has no contact, email, phone or name field; a personal note never reaches a reader, the audit or the stored rows | 27 | 3 | 1 (`EMAIL_ROLE`) | none |
| PS-AC15 | `CR014-PS15.test.ts` | All four kinds of member read and score; a person with no organization is refused; no session gets 401; a signed-in user cannot add, change or delete a score row through the Data API | 4 | 8 | none | 4 (route guard order, migration deny-by-default) |
| PS-AC16 | `CR014-PS16.test.ts` | Scoring leaves the draft row, the M5 audit rows and the queue unchanged; nothing is SENT; a LOW score does not reject and a HIGH score does not approve | 6 | 5 | 2 (`LOW`, `HIGH`) | 2 (persona routes export only GET and POST) |
| | | | **160** | **78** | **29** | **12** (plus 6 file-queue) |

**Cases that are layer-1-only today:** all 16 (layer 2 is skipped until the flag, the server and the credentials exist). **Cases that stay partly layer-1-only even after the integration unless the coordinator provides the controllable AI:** PS03 (the cheating answer), PS04 (the four band outcomes through the route), PS07 (the warning for each band through the route), PS06 (the Low, failed and pending conditions), PS12, PS13, PS14, PS16 (a Low or High result through the route). For these the layer-1 half still proves the rule on the contract; only the "through the real route" half waits.

## Assumptions the coordinator must confirm (a failure may be a wrong assumption, not a bug)

Written against the contract header and the design; each is stated once here and in the test that depends on it.

1. **POST status.** On the default mock queue `POST /api/drafts/[id]/persona-scores` answers **201** with a `PersonaScoreView` (READY, or FAILED after the one retry). On the file queue (`CR014_QUEUE=file`) it answers **202** with `PersonaScorePending`, and `GET /api/drafts/persona-scores/[taskId]` answers `done` (with the view) or `failed`.
2. **Refusals.** A draft in a state that cannot be scored, **and an older version of a draft** (the M5 "only the newest version acts" rule), answer **409 `CONFLICT`**; the fourth scoring of one version answers **429 `RATE_LIMITED`** and the count includes the automatic scoring; another organization's draft and a made-up id answer an identical **404 `NOT_FOUND`**; a signed-in person with no organization answers **404 `ORG_NOT_FOUND`**; no session answers **401**; no role is refused (all three roles may read and score), so no `ROLE_DENIED` row is expected.
3. **GET never refuses a readable draft.** A draft that was never scored (and a draft in a state that cannot be scored) answers **200** with `state: "NOT_SCORED"`, `result: null`, `scorings_used: 0` and the label. Reading never starts a scoring.
4. **Seeded drafts are not auto-scored.** A draft inserted directly in the database (as the M5 suites do) has `scorings_used: 0`. The automatic scoring starts only on the real paths: after generation reaches DRAFT_READY, and after an edit creates a new version (PS09 waits up to a minute for it on the mock; PS10 counts it).
5. **The `persona` summary.** After a scoring, `DraftView.persona` and `DraftQueueItem.persona` carry `{state, band, overall}` of the newest version; before one they are `null` or absent.
6. **Audit.** Rows `PERSONA_SCORE_REQUESTED`, `PERSONA_SCORE_READY`, `PERSONA_SCORE_FAILED` with the draft id as `target_id` (or in `details`); the READY row's `details` hold `band` and `overall` (design section 3 names "band and overall"); every value in `details` is an id, a number, a time or a short code of at most 64 characters with no spaces, never a sentence; one REQUESTED and one READY row for one successful scoring.
7. **The score table.** `draft_persona_scores`, one row per scoring, with columns `org_id` and `draft_id`; deny-by-default for a signed-in user (a read through the Data API answers `[]`, 401, 403 or 404; an insert is refused; a change or delete has no effect). If the table or the columns are named otherwise, `dbScoreRows` in `CR014-support.ts` is the one place to change.
8. **A FAILED view** has `result: null` (on a version with no earlier success), `warning: null` and a plain `failure` text with no JSON, no field paths and no code words (PS13 checks this).
9. **Controllable AI by domain**, including sub-domains (see the table above).
10. **The persona panel** is a `.tsx` file under `components/approvals` whose path contains `persona` or whose text names `persona-scores`, `PersonaScoreView`, `PERSONA_LOW_WARNING` or `PERSONA_SCORE_LABEL`; the static screen checks (PS07, PS08) find it by that. A `disabled` button line in the decision screens must not mention the score (PS06).
11. **The seam.** PS13 layer 1 imports `parsePersonaAnswer` and `PersonaShapeError` from `lib/server/persona-seam.ts` (the coordinator's stand-in). If the join renames them, only that import line of PS13 changes.

## Things to do at the integration (outside this suite's files)

- `tests/support/m5.ts` holds `DRAFT_ROUTE_METHODS`, and `M5-AC67` fails any route under `/api/drafts/` that is not in it. The two new routes, `/api/drafts/[id]/persona-scores` (GET, POST) and `/api/drafts/persona-scores/[taskId]` (GET), must be added there, or `M5-AC67` will report them as unexpected draft routes. PS16 checks the same two paths itself. This file is not WS-QA's for CR-014, so it was not changed.
- The M5 static scans over `app/api/drafts/**` (`draftSourceFiles`) will also read the persona route files: that is intended.
- `personaSourceFiles()` (PS12, PS13, PS14, PS16 static) reads every non-test file under `lib/ai`, `lib/server`, `lib/domain` and `app/api/drafts` with `persona` in its path. Today that is only the stand-in seam. After the join it includes the real service and scorer; a finding there is a place to look at, not always a bug (the message names the line).

## What is NOT covered

- **Real AI quality.** Whether the five readers are sensible, whether a real model follows the rubric or ignores an instruction hidden in a quote. The mock scorer never reads the draft, so the injection cases prove the part that is the code's job (numbers come from ratings, the draft is unchanged, the audit holds no text), not the model's behaviour. Run them again against a real or controllable AI.
- **Real browser screens.** No click-through. The screen checks are static presence checks of the persona panel's source (label, warning, words) and of the disabled-button lines. How the panel looks and reads is for the owner's walk-through.
- **The live database guard and row security** (trigger, grants, policies of the score table): WS-SEC's own tests. PS15 checks only the acceptance-level view of it (a user token cannot add, change or delete a score and sees nothing of another organization); an insert refused because a column name is wrong would look the same as one refused by the guard, so a green PS15 is not a substitute for the WS-SEC test.
- **A named person or a profile address used as a role.** `PersonaRole` refuses an `@` and digits and more than six words; it accepts `Jane Smith` and `linkedin.com/in/jane-doe`. The design leaves a named person to the server's persona rule and the prompt. Nothing here can prove that rule from the contract. The layer-2 checks (`personalDataInValue` on everything a person sees, the audit and the stored rows) catch an email, a phone-like number and a profile address if one is ever shown or stored.
- **The pending state through the default mock.** On the mock queue a scoring ends before the answer returns, so "pending" needs `CR014_QUEUE=file` with nobody answering.
- **Load, timing and cost.** Only "within a minute" for the automatic scoring (PS09). No performance test.
- **Anything that needs the paid APIs.** None is called.
