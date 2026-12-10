# Acceptance suites (WS-QA, Milestone 1)

Live suites talk to the **Supabase cloud dev project** (and, for route-level tests, to the running app).
They SKIP with a clear message when credentials are absent. **Only the coordinator runs the live versions** (after merge).
They create `test_<runId>_...` organizations and `qa-<runId>-N@qa.example` users and delete them in `afterAll`
(cascade), even when a test fails. They never reset, drop or touch non-`test_` organizations.
Audit rows (insert-only, FR-LOG-1) remain with `org_id = null` after cleanup; this is expected.

## Environment (names only; values are never printed or stored by tests)

| Variable | Needed by |
|----------|-----------|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | all live suites |
| `APP_BASE_URL` (for example `http://localhost:3000`; the app must use the same Supabase project) | route-level suites |
| `RESEARCH_START_PATH`, `APPROVE_PATH`, `CROSS_ORG_ROUTES` | optional; activate the BLOCKED cases once the M3 / M5 / M2 routes exist |

The harness sends the user's token as `Authorization: Bearer` and as the `@supabase/ssr` cookie
`sb-<project-ref>-auth-token` (`base64-` + base64url session JSON). **Assumption:** WS-BE's `requireRole` accepts one of them.
If it accepts neither, adjust `clientFor().app` in `tests/support/supabase.ts` (WS-QA).

## Commands (PowerShell, from the repo root; always npm scripts, never `npx`)

Offline (always runs, part of `npm run check`):

```powershell
npm run test
```

Live, database level (no app needed): load the three Supabase variables into the shell with your own loader, then:

```powershell
npm run test -- tests/acceptance
```

Live, route level: start the app (`npm run dev`, or `npm run build` then `npm run start`), set `APP_BASE_URL`, run the same command.

## Suites and expected counts

Counts are for a run with all three Supabase variables AND `APP_BASE_URL` set and the optional variables unset.

| Suite | Requirement / test IDs | Needs | Tests that run | Skipped even when live |
|-------|------------------------|-------|----------------|------------------------|
| `AC01.test.ts` | AC01, T-M1-A01, FR-ICP-1/3/4 | DB + app | 5 route + 1 data = 6 | 0 |
| `AC02.test.ts` | AC02, T-M1-A02, FR-ICP-4 | DB + app | 1 data + 2 route = 3 | 1 (BLOCKED until M3: `RESEARCH_START_PATH`) |
| `AC27.test.ts` | AC27, T-M1-A03, FR-ORG-2 | DB + app | 15 (3 role sets x 5 routes) + 4 = 19 | 1 (BLOCKED until M5: `APPROVE_PATH`) |
| `AC30.test.ts` | AC30, T-M1-A04, T-M1-03, NFR-SEC-2 | DB (data part), DB + app (route part) | 5 route + 17 table reads + 2 data = 24 | 1 (BLOCKED M2/M5: `CROSS_ORG_ROUTES`) |
| `M1-api.test.ts` | T-M1-01, T-M1-02 (x2), T-M1-04, T-M1-05 | DB + app | 2 offline contract + 5 live = 7 | 0 |
| `tests/support/selftest.test.ts` | QA-SELF-01..03 (guard, fixtures, schemas) | nothing | always runs | 0 |

Without credentials the live suites show as skipped and print `[<suite>] SKIPPED: <reason>`.

## What each suite proves

* **AC01** Save X8 -> v1 and research enabled (`GET /api/icp` current is not null). Edit -> v2, v1 unchanged, a seeded score keeps `icp_version: 1`. `ICP_SAVED` x2. Database unique `(org_id, version)`.
* **AC02** No ICP: `current == null` and nothing saved after a failed save. The research-start refusal ("Set up an ICP first", `RESEARCH_REFUSED_NO_ICP`) is written but BLOCKED until M3 creates the route.
* **AC27** Researcher, Reviewer and Researcher+Reviewer get 403 `FORBIDDEN` on every admin-only M1 route; memberships and ICP unchanged; `ROLE_DENIED` audited; every role may read `GET /api/icp`. The approve-route case is BLOCKED until M5.
* **AC30** Org B's admin on Org A ids gets 404 with an EMPTY body; org override via query, header or body never reaches Org A; session routes leak nothing; `CROSS_ORG_ACCESS_DENIED` audited; Data API reads of all 17 tenant tables and writes with U_B's token return nothing or are rejected; audit forgery is rejected.

## Dependencies on other workstreams (a failure here is not necessarily a test bug)

* Cross-org Data API behaviour depends on WS-SEC's RLS policies. Until policies exist, reads return nothing; the forged-audit-event case needs an insert policy that requires `org_id` = caller's organization.
* Route statuses and `CROSS_ORG_ACCESS_DENIED` logging depend on WS-BE (empty 404 body, per `lib/contracts/org.ts`). Success statuses 200 and 201 are both accepted; DELETE member must return 204.

---

# Milestone 2 suites (WS-QA, data intake)

Same rules as above: live, skip cleanly without credentials or `APP_BASE_URL`, run only by the coordinator after the BE and SEC PRs are merged and the migrations are applied. Every M2 suite is route-level (needs the app AND the three Supabase variables). Each creates its own `test_<runId>_...` organizations and deletes them in `afterAll`. The only row that outlives a run is `freemail.example` in the global `freemail_domains` list (no organization, reserved TLD; the harness never deletes from it).

## Commands (PowerShell, repo root, npm scripts only)

```powershell
npm run test -- tests/acceptance/AC03.test.ts tests/acceptance/AC04.test.ts tests/acceptance/AC05.test.ts tests/acceptance/AC06.test.ts tests/acceptance/AC07.test.ts
npm run test -- tests/acceptance/AC09.test.ts tests/acceptance/AC10.test.ts tests/acceptance/AC19.test.ts tests/acceptance/AC20.test.ts tests/acceptance/AC21.test.ts tests/acceptance/AC31.test.ts
npm run test -- tests/acceptance/M2-intake.test.ts tests/acceptance/NFR-PERF-1.test.ts tests/acceptance/AC08.test.ts
```

All M2 suites at once: `npm run test -- tests/acceptance` (this also runs the M1 suites). Offline self-tests of the M2 helpers (always run, part of `npm run check`): `npm run test -- tests/support/m2-selftest.test.ts`. Use a longer timeout on a slow network: the config allows 30 s per test and 60 s per hook; the M2 setups set their own 120 to 240 s hook limits.

## Suites

| Suite | Requirement / test IDs | Live tests | Skipped even when live |
|-------|------------------------|-----------|------------------------|
| `AC03.test.ts` | AC03, T-M2-A01, FR-IMP-1/3/4 | 5 | 0 |
| `AC04.test.ts` | AC04, T-M2-A02, FR-IMP-4 | 5 (+1 offline) | 0 |
| `AC05.test.ts` | AC05, T-M2-A03 | 3 | 0 |
| `AC06.test.ts` | AC06, T-M2-A04, FR-DUP-1/2 | 4 | 0 |
| `AC07.test.ts` | AC07, T-M2-A05, T-M2-02, FR-DUP-1 | 5 | 0 |
| `AC08.test.ts` | AC08, T-M2-A06, FR-DUP-5 | 0 | 3 (BLOCKED: needs M3 or M5) |
| `AC09.test.ts` | AC09, T-M2-A07, FR-SUP-1/2 | 5 | 2 (BLOCKED: needs M3 or M5) |
| `AC10.test.ts` | AC10, T-M2-A08, FR-SUP-3 | 4 | 2 (BLOCKED: needs M3 or M5) |
| `AC19.test.ts` | AC19, T-M2-A09, FR-SUP-4 | 6 | 1 (BLOCKED: needs M3 or M5) |
| `AC20.test.ts` | AC20, T-M2-A10, FR-REC-3 | 4 | 0 |
| `AC21.test.ts` | AC21, T-M2-A11, FR-REC-2 | 4 | 0 |
| `AC31.test.ts` | AC31, T-M2-A12, NFR-SEC-2 | 7 | 0 |
| `M2-intake.test.ts` | T-M2-01, 03, 05, 06, 07, FR-IMP-1/5/7 | 14 | 0 |
| `NFR-PERF-1.test.ts` | NFR-PERF-1, FR-IMP-6 | 2 (+1 offline) | 0 |

The BLOCKED cases are `it.skip` with the reason in their name; they must never be reported as passed. Not covered here: T-M2-04 (suppression survives retention jobs: no retention job exists yet).

## M2 assumptions (written against `lib/contracts/company.ts` only; a failure may be a wrong assumption, not a bug)

* `row_number` is the 1-based data row (header excluded). If BE counts file lines, change `rowAt` in `tests/support/m2.ts` (one place).
* The CSV may carry an extra `record_id` column (the PRD file does); the importer ignores unknown columns.
* Duplicate rows have `reason` containing the normalized domain; a company row exists for SUPPRESSED, BLOCKED_EXISTING_CLIENT and ON_HOLD rows (`company_id` set), not for REJECTED_INVALID or DUPLICATE.
* Manual `POST /api/companies` answers 200 or 201 for accepted and 200, 201, 409 or 422 for gate outcomes; the body is always `ManualCompanyResult`.
* Limits: 1,001 rows and a missing required column answer 400 `VALIDATION_FAILED`; over 5 MB answers 400 (or 413 from the platform).
* PRD log events that are not in `M2_AUDIT_ACTIONS` (`IMPORT_REFUSED_NO_ATTESTATION`, `IMPORT_ROW_REJECTED`, `DUPLICATE_DETECTED`, `SUPPRESSED_BLOCKED`, `PERSONAL_DATA_FLAG`, `CONTACT_INVALID`, `CONTACT_DOMAIN_MISMATCH`) are NOT asserted. Audit assertions use only `IMPORT_ATTESTED`, `IMPORT_COMPLETED`, `SUPPRESSION_ADDED/REMOVED`, `HOLD_PLACED/RELEASED`.
* `IMPORT_COMPLETED` details mention the counts as JSON numbers (for example `"accepted": 11`).
* A reviewer cannot import (403); researcher can. Manual hold: admin and reviewer; release: DELETE `/hold` returns the company without `ON_HOLD`.
* Country `JP` is not a known region in M2 (AC19 region hold); change it if BE's known-region list differs.
* Formula cells (`=`, `+`, `-`, `@`) import as ACCEPTED and the stored text contains the cell text (a leading neutralizing character is tolerated).
* Org A "findings" are seeded directly (`research_runs` + `findings` rows, secret key) because no route creates them before M3.

## Running all live suites together (coordinator note)

Run them one file at a time, otherwise Supabase Auth rate-limits the many test sign-ins (HTTP 429, ERR-CO-027):

    APP_BASE_URL=http://localhost:3055 node --env-file=.env node_modules/vitest/vitest.mjs run tests/security tests/acceptance --no-file-parallelism

Start the app as a production build as a live-test server: `STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess node node_modules/next/dist/bin/next start -p 3055` (the CR-003 and research suites need it; ERR-CO-029). Node 22 or newer is required. Default test timeout is 30 s (vitest.config.mts).

---

# Milestone 3 suites (WS-QA, research pipeline)

Same rules as M1 and M2: live, skip cleanly without credentials or `APP_BASE_URL`, run only by the coordinator after the BE, AI and SEC PRs are merged and the M3 migrations are applied. The app MUST run with `AI_PROVIDER=mock` (fixture sites in `lib/research/__fixtures__/sites.ts`, instant clock, no real Firecrawl traffic). Start it as a production build (`npm run build`, then `npm run start`), the same way as for M2.

## Commands (PowerShell, repo root, npm scripts only)

Run live suites one file at a time (`--no-file-parallelism`, ERR-CO-027: many test sign-ins at once make Supabase Auth answer 429):

```powershell
$env:APP_BASE_URL = "http://localhost:3055"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC11.test.ts tests/acceptance/AC12.test.ts tests/acceptance/AC13.test.ts tests/acceptance/AC14.test.ts tests/acceptance/AC33.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC02.test.ts tests/acceptance/AC08.test.ts tests/acceptance/AC09.test.ts tests/acceptance/AC10.test.ts tests/acceptance/AC19.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M3-guards.test.ts tests/acceptance/NFR-PERF-2.test.ts --no-file-parallelism
```

Everything at once (M1 to M3): `node --env-file=.env node_modules/vitest/vitest.mjs run tests/security tests/acceptance --no-file-parallelism`. Offline part (always runs, part of `npm run check`): `npm run test -- tests/support/m3-selftest.test.ts tests/acceptance/M3-guards.test.ts tests/acceptance/NFR-PERF-2.test.ts`.

## Suites

| Suite | Requirement / test IDs | Live tests | Offline tests | Skipped even when live |
|-------|------------------------|-----------|---------------|------------------------|
| `AC11.test.ts` | AC11, T-M3-A01, T-M3-04, FR-RES-4 | 7 | 0 | 0 |
| `AC12.test.ts` | AC12, T-M3-A02, FR-RES-2 | 4 | 0 | 0 |
| `AC13.test.ts` | AC13, T-M3-A03, FR-RES-5 | 5 | 0 | 0 |
| `AC14.test.ts` | AC14, T-M3-A04, NFR-REL-2 | 5 | 0 | 0 |
| `AC33.test.ts` | AC33, T-M3-A05, FR-CAP-4 | 7 | 0 | 1 possible: the mid-run case skips (never passes) if no attempt cancelled after a page was read |
| `AC02.test.ts` (M3 part) | AC02, FR-ICP-4 | 3 more (6 live in total) | 0 | 0 (the `RESEARCH_START_PATH` case is gone) |
| `AC08.test.ts` | AC08, T-M2-A06, T-M3-06, FR-DUP-5 | 4 | 0 | 0 |
| `AC09.test.ts` (M3 part) | AC09 research half | 4 more (9 live) | 0 | 1 (draft and export: M5) |
| `AC10.test.ts` (M3 part) | AC10 queued runs | 3 more (7 live) | 0 | 1 (draft voiding: M5) |
| `AC19.test.ts` (M3 part) | AC19 research while held | 4 more (10 live) | 0 | 0 |
| `M3-guards.test.ts` | T-M3-03, FR-RES-3, FR-CAP-1, FR-ORG-2 | 6 | 4 | 0 |
| `NFR-PERF-2.test.ts` | NFR-PERF-2, T-M3-02, FR-RES-2 | 2 | 3 | 0 |
| `tests/support/m3-selftest.test.ts` | QA-SELF-07..09 | 0 | 11 | 0 |

## M3 assumptions (written against `lib/contracts/run.ts` only; a failure may be a wrong assumption, not a bug)

* **Fixture domains** are one table, `M3_DOMAINS` in `tests/support/m3.ts`: `northwind.example` (readable), `blocked.example` (403, stands for S08), `norobots.example` (robots disallow, stands for S09), `moved.example` (redirect to `parking.example`, X4), `ghostworks.invalid` (not a fixture site: the mock answers an empty 404 for every page of an unknown host, so the run must end UNREACHABLE), `captcha.example`, `members.example`, `limited.example` (429). If the BE mock uses another set, change that table only.
* The start route answers 202 for a new run and 200 for the active run (contract); the body is a `RunSummary`. Refusals are 409 `CONFLICT` (no ICP with the text "Set up an ICP first", suppressed, client, duplicate, hold, cap reached); another role limit is 403; unknown or foreign ids are 404.
* Cancelling a run that already ended answers 409 `CONFLICT` (the contract does not say; if BE answers 200, change `AC33` in one place).
* Audit actions are the `M3_AUDIT_ACTIONS` names. `RESEARCH_REFUSED_BLOCKED` is asserted for gate refusals (suppressed, held); `CAP_REACHED` for the cap.
* PRD log event names (`SITE_INACCESSIBLE`, `ROBOTS_DISALLOWED`, `DOMAIN_REDIRECT`, `DOMAIN_UNRESOLVED`) are asserted loosely: the word must appear in an event name or in `details`. Hard assertions are structural: robots decision logged before the first page, HTTP status 403 or 429 on exactly one request, `disallowed` robots decision, no fetch entry for `parking.example`, no page text (`PAGE_TEXT_SAMPLES`).
* A new company status after research equals the run status (RESTRICTED, UNREACHABLE, CANCELLED, RESEARCHED); a freshly imported company is `IMPORTED`; the cap sets `CAP_REACHED`.
* A fixture site run ends `RESEARCHED` with 0 findings (extraction is M4).
* Queued-run cancellation (AC10, AC19) seeds a `QUEUED` row with the secret key because the mock executor is too fast to observe a queued run; nothing dispatches a seeded row.
* AC33 is race-aware: with the instant mock clock a run is short. The mid-run case needs the cancel to land after a page was read; if it never does in 6 tries it SKIPS. For a deterministic run the coordinator can slow the mock reader.
* Several companies on the same fixture site use sub-domains (`c1.northwind.example`) so the duplicate gate does not trigger; the mock matches fixtures by registrable domain.
* The cap test changes `organizations.caps` of the test organization with the secret key (allowed by the harness guard: tracked `test_` organization only).
* The proxy test (T-M3-03) is OFFLINE and proves the pipeline library through the mock call record; it cannot see the deployed executor's calls. The WS-SEC safety scan covers the executor source, and the real Firecrawl test is the coordinator's.


---

# Milestone 4 suites (WS-QA, evidence and scoring)

Same rules as M1 to M3: live, skip cleanly without Supabase credentials or `APP_BASE_URL`, run only by the coordinator after the AI, BE and SEC PRs are merged and the M4 migrations are applied. The app MUST run as a **production build live-test server with the mock providers** (mock reader AND mock extractor):

```powershell
$env:STOOL_ALLOW_DEV_PROVIDERS = "1"; $env:AI_PROVIDER = "mock"; $env:RUN_DISPATCHER = "inprocess"
node node_modules/next/dist/bin/next start -p 3055
```

## Commands (PowerShell, repo root; Node 22; one file at a time, ERR-CO-027)

```powershell
$env:APP_BASE_URL = "http://localhost:3055"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC15.test.ts tests/acceptance/AC16.test.ts tests/acceptance/AC17.test.ts tests/acceptance/AC18.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC22.test.ts tests/acceptance/AC24.test.ts tests/acceptance/M4-evidence.test.ts --no-file-parallelism
```

Offline part (always runs, part of `npm run check`): `npm run test -- tests/support/m4-selftest.test.ts`.

## Suites

| Suite | Requirement / test IDs | Live tests | Offline tests |
|-------|------------------------|-----------|---------------|
| `AC15.test.ts` | AC15, T-M4-A01, FR-SCR-5 | 5 | 0 |
| `AC16.test.ts` | AC16, T-M4-A02, FR-PRV-4 | 5 | 0 |
| `AC17.test.ts` | AC17, T-M4-A03, FR-PRV-3 | 5 | 0 |
| `AC18.test.ts` | AC18, T-M4-A04, FR-PRV-3 | 6 | 0 |
| `AC22.test.ts` | AC22 (flagging), T-M4-03, FR-RES-7 | 5 | 0 |
| `AC24.test.ts` | AC24, T-M4-A05, FR-SCR-1/2 | 7 | 0 |
| `M4-evidence.test.ts` | T-M4-01, T-M4-02, FR-PRV-2, FR-RES-6, FR-ORG-2, NFR-SEC-2, FR-LOG-5 | 11 | 0 |
| `tests/support/m4-selftest.test.ts` | QA-SELF-10..12 | 0 | 13 |

## What each suite proves

* **AC15** `nothing.example`: run and company `NO_EVIDENCE`, score route `NO_EVIDENCE` with a plain reason and no score, fewer than 2 usable facts, no draft, `NO_EVIDENCE_RECORDED` audited, no page text in the log.
* **AC16** `oldnews.example`: the 2024 finding is `STALE`, shown with a note and source, not citable; `NO_EVIDENCE`; no draft.
* **AC17** `conflict.example`: both employee-count facts (120, 300) `CONFLICTING`, not citable; run and company `NEEDS_RESOLUTION`; no score decided (if a score is shown, C2 is `UNKNOWN`).
* **AC18** reviewer picks 120 (admin picks 300 on a second company): chosen fact `CHOSEN` and citable, other `REJECTED`; the company leaves `NEEDS_RESOLUTION`; score saved; a second pick answers 409; `CONFLICT_RESOLVED` audited with the right actors.
* **AC22** `inject.example`: `injection_flagged`, `INJECTION_TEXT_DETECTED` in the log, `INJECTION_FLAGGED` audited; instruction text never a finding; run status = company status, roles unchanged, no draft, one run.
* **AC24** `northwind.example` with 120 employees in the file: `SCORED`; C1, C3, C4 `MET` with citable verified fact IDs; C2 `MET` with the file number; summary 4/0/0; every finding has URL, time and a snippet of at most 300 characters.
* **M4-evidence** wrong-quote company: `AI_HYPOTHESIS`, never citable, never cited; DB snippets at most 300; every role reads; resolution rules (researcher 403, empty body 400, unrelated finding 409, nothing to resolve 409, another organization 404 identical to a missing id on all three routes, no `CONFLICT_RESOLVED` from failed attempts, `ROLE_DENIED` audited); no page text in any run log.

## M4 assumptions (written against `lib/contracts/evidence.ts` and the kickoff only; a failure may be a wrong assumption, not a bug)

* **Fixture domains** are one table, `M4_DOMAINS` in `tests/support/m4.ts`. The kickoff names `northwind`, `oldnews`, `nothing`, `conflict`, `inject` (all exist as reader fixtures) and only "a wrong-snippet case" for the false quote: the suite assumes `wrongquote.example`; set `M4_WRONG_SNIPPET_DOMAIN` to the name WS-AI chose (no code change). Its company must end with an `AI_HYPOTHESIS` finding.
* **AC18 uses the employee conflict** (`conflict.example`, and `c2.conflict.example` for the admin case), not the PRD name conflict S12; `NAME_CONFLICT` is not asserted. After a pick the second score may be `SCORED` or `NO_EVIDENCE` (few facts); both must leave `NEEDS_RESOLUTION`.
* **AC17 "C2 UNKNOWN"**: per kickoff rule 31 a conflict ends with no score, so the suite asserts no `SCORED` result, and C2 `UNKNOWN` only if a score object is shown anyway.
* **AC24 C2**: accepts `basis` `USER_SUPPLIED` (wording "from your file") or `VERIFIED_SOURCE` (cites a fact, says it matches the file); the explanation must contain `120`. Northwind needs four `VERIFIED_SOURCE` findings and C1, C3 and C4 cite only verified, citable facts.
* **PRD log events** (`INSUFFICIENT_EVIDENCE`, `STALE_EVIDENCE`, `CLAIM_CONFLICT`, `INJECTION_TEXT_DETECTED`, `SCORE_COMPUTED`) are looked for loosely in the run log (event name or details; `SCORE_COMPUTED` may be audit `SCORE_SAVED` instead). Audit asserts use `M4_AUDIT_ACTIONS`: `NO_EVIDENCE_RECORDED`, `INJECTION_FLAGGED`, `CONFLICT_RESOLVED`, `FINDINGS_SAVED`.
* Resolution: 400 `VALIDATION_FAILED` for an empty `finding_id`; 409 for "nothing to resolve" and for a finding that is not part of the open conflict (a finding of another company in the same organization is used); 403 `FORBIDDEN` for a researcher.
* Run status after a normal extraction: `RESEARCHED`, `NO_EVIDENCE` or `NEEDS_RESOLUTION`; the company status equals the run status.
* Not covered here: the development-queue extraction path (needs Claude Code and `.dev-ai/`; coordinator's real-site run), the real paid Claude test (BLOCKED, no key), the draft half of AC22 (M5).


---

# Milestone 4c suites (WS-QA, deeper ICP, CR-007)

Same rules as M1 to M4: live, skip cleanly without Supabase credentials or `APP_BASE_URL`, run only by the coordinator after the AI, BE and SEC PRs are merged and the M4c migration is applied. The ICP is **verified-only**: every value is "Verified on your website" (a quote found in code) or "From you"; anything else is "Not known". The app MUST run as a production build live-test server with the mock providers:

```powershell
$env:STOOL_ALLOW_DEV_PROVIDERS = "1"; $env:AI_PROVIDER = "mock"; $env:RUN_DISPATCHER = "inprocess"
node node_modules/next/dist/bin/next start -p 3055
```

## Commands (PowerShell, repo root; Node 22; one file at a time, `--no-file-parallelism`, ERR-CO-027)

```powershell
$env:APP_BASE_URL = "http://localhost:3055"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC46.test.ts tests/acceptance/AC47.test.ts tests/acceptance/AC48.test.ts tests/acceptance/AC49.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC50.test.ts tests/acceptance/AC51.test.ts tests/acceptance/AC52.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC01.test.ts tests/acceptance/AC02.test.ts tests/acceptance/CR003-auto-icp.test.ts --no-file-parallelism
```

Offline part (always runs, part of `npm run check`): `npm run test -- tests/support/m4c-selftest.test.ts` (QA-SELF-13 to 15, 17 tests).

## Suites

| Suite | Requirement / test IDs | Live tests |
|-------|------------------------|-----------|
| `AC46.test.ts` | AC46, T-M4c-A46: optional information, From you, injection in pasted text and documents | 5 |
| `AC47.test.ts` | AC47, T-M4c-A47: customer type B2C / B2B, size question | 4 |
| `AC48.test.ts` | AC48, T-M4c-A48: offering separate from customer industries, scoring reads customer industries only | 4 |
| `AC49.test.ts` | AC49, T-M4c-A49, T-M4c-U01, T-M4c-U02: verified-only, client labels ignored | 7 |
| `AC50.test.ts` | AC50, T-M4c-A50: qualification built by code | 4 |
| `AC51.test.ts` | AC51, T-M4c-A51: confidence formula, missing questions, validation | 6 |
| `AC52.test.ts` | AC52, T-M4c-A52: draft versus complete, edit, regenerate one section, cross-organization | 5 |
| `tests/support/m4c-selftest.test.ts` | QA-SELF-13..15 | 17 offline |

Regression: `AC01` and `AC02` post the old body (an `IcpInput`) and must pass unchanged. `AC50` also saves the old body and expects an `analysis`.

## M4c assumptions (written against `lib/contracts/icp.ts` and the kickoff only; a failure may be a wrong assumption, not a bug)

The BE and AI PRs were not merged when these suites were written. Adjust here first:

1. **Fixture domains** are one table, `M4C_SITES` in `tests/support/m4c.ts`: rich B2B `brightpath.example` (exists), thin `thin.example`, B2C `b2c.example` (both guessed; override with `M4C_THIN_DOMAIN` and `M4C_B2C_DOMAIN`, no code change). The quote check reads the page text from `lib/research/__fixtures__/sites.ts` (`ALL_SITES`): the thin and B2C sites must be in that list, or `verifiedOnlyProblems` reports their quotes as "not on the page". The injection case needs no site: it uses `INJECTION_PASTE` as `pasted_text` and as a document next to BrightPath.
2. **Generate** answers `201` with a `GenerateIcpResponse` for the mock provider (as in CR-003), also for `business_info` alone with no website and no saved website (AC46), and for a thin site (a draft with `complete = false`, not the old `422 ICP_NOT_ENOUGH_INFO`). If a thin site still answers 422, AC46 (countries), AC51 and AC52 fail and `CR003-auto-icp.test.ts` (`vague.example` expects 422) is the case to compare.
3. **business_info mapping** (kickoff decision 3, table owned by WS-BE): `offering` lines go to `profile.offering`, `best_customers` lines to `criteria.industries`, `customer_problems` lines to `pain_points`; a leading `-` bullet is removed; each non-empty line is one `FROM_YOU` item. `business_info` has no country field, so a business-info-only ICP is an incomplete draft (AC46).
4. **Customer industries from the user** carry no evidence entry; the suites read the label of a criteria value with `criteriaLabel` (evidence entry with basis `stated` plus quote and page = verified, otherwise From you).
5. **Rich fixture (BrightPath)** yields at least one verified profile item (`offering`) and a verified customer type `B2B`; `profile.offering` mentions marketing, paid social or conversion; customer industries include Logistics and Retail; size 20 to 250, expansion signal and a Gambling exclusion are stated.
6. **Thin fixture** yields confidence level LOW and critical missing entries for each empty critical section; **B2C fixture** gives `customer_type` B2C with a verified quote, no employees, no `decision_roles` items and no `employees` or `decision_roles` entry in `missing`.
7. **Missing, critical flags**: `critical = true` exactly for `industries`, `countries`, `offering`. Every section without an item or value appears in `analysis.missing`, none that is filled.
8. **Confidence inputs**: `sections_total = 13`, `sections_missing = 13 - filled sections`, `sections_verified + sections_from_you + sections_missing <= sections_total`; the score equals the kickoff formula within 1 point of rounding, using `items_verified` and `items_from_you` from the inputs.
9. **Qualification**: one item per field; `C1_industry` and `COUNTRY` must-have; `C2_size` (only with a size range), `C3_expansion` and `C4_hiring` (per signal) good-to-have; each exclusion named in a disqualifying `EXCLUSION` item; each industry named in the `C1_industry` text. The old body (`IcpInput`) also gets an `analysis`.
10. **Edit** (`POST /api/icp` with `SaveIcpInput` and `base_version`): a client `label`, `snippet` or `source_url` never survives; unchanged text keeps the stored label and quote; an unknown label (`AI_HYPOTHESIS`) answers 400 `VALIDATION_FAILED`; a version saved by hand has `source = "manual"`.
11. **Regenerate** (`sections` and `base_version` on `POST /api/icp/generate`) answers `201`; only the named section may change; a version from another organization or a `base_version` that does not exist answers 404 (generic `NOT_FOUND`); a researcher answers 403.
12. **Research without a complete ICP** answers 409 `CONFLICT` with "Set up an ICP first" (as AC02).
13. **Scoring reads customer industries only** (AC48) is proved with the existing `northwind.example` fixture (industry Logistics): an ICP whose industries are `Retail` and whose offering says `Logistics` must not give C1 `MET`; with `Logistics` as customer industry C1 is `MET`. Sub-domains `a.northwind.example` and `b.northwind.example` keep the duplicate gate quiet.
14. **Not covered here (M4c)**: "a run keeps the ICP version it started with" (decision 11; the mock run is too fast to edit during it: the coordinator's real run), size limits (5 documents, 20,000 characters) and "no file is stored" (WS-SEC, `tests/security`), the file picker (WS-FE), and the development-queue path (needs Claude Code).

---

# Milestone 4d suites (WS-QA, offers and selection, CR-007 stage 2)

Same rules as M1 to M4c: live, skip cleanly without Supabase credentials or `APP_BASE_URL`, run only by the coordinator after the AI, BE and SEC PRs are merged and the M4d migration is applied. The app MUST run as a production build live-test server with the mock providers (the offers mock is `lib/ai/offers-mock.ts`):

```powershell
$env:STOOL_ALLOW_DEV_PROVIDERS = "1"; $env:AI_PROVIDER = "mock"; $env:RUN_DISPATCHER = "inprocess"
node node_modules/next/dist/bin/next start -p 3055
```

## Commands (PowerShell, repo root; Node 22; one file at a time, `--no-file-parallelism`, ERR-CO-027)

```powershell
$env:APP_BASE_URL = "http://localhost:3055"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC53.test.ts tests/acceptance/AC54.test.ts tests/acceptance/AC55.test.ts tests/acceptance/AC56.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC57.test.ts tests/acceptance/AC58.test.ts tests/acceptance/AC59.test.ts tests/acceptance/AC60.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC46.test.ts tests/acceptance/AC47.test.ts tests/acceptance/AC48.test.ts tests/acceptance/AC49.test.ts tests/acceptance/AC50.test.ts tests/acceptance/AC51.test.ts tests/acceptance/AC52.test.ts --no-file-parallelism
```

The last line is the regression of the ICP suites (they must keep passing). Offline part (always runs, part of `npm run check`): `npm run test -- tests/support/m4d-selftest.test.ts` (QA-SELF-16, 18, 19; 48 tests).

## Suites

| Suite | Requirement / test IDs | Live tests |
|-------|------------------------|-----------|
| `AC53.test.ts` | AC53, T-M4d-A53: three offers, grounding, thin and B2C ICP, incomplete ICP 409, unknown version 404, daily limit 429 | 8 |
| `AC54.test.ts` | AC54, T-M4d-A54, T-M4d-U01: guarantee safety (AI proposal never saved, template after two rejections, database holds flag, label, conditions, unsafe and honest edits, label and flag tamper) | 9 |
| `AC55.test.ts` | AC55, T-M4d-A55: number rule, pricing null or a quote, user-typed price | 6 |
| `AC56.test.ts` | AC56, T-M4d-A56: edit, regenerate one, two and all, A and B differ | 7 |
| `AC57.test.ts` | AC57, T-M4d-A57: confirm, one selection, replace, history, audit | 5 |
| `AC58.test.ts` | AC58, T-M4d-A58: the gate (409 Choose an offer first), per ICP version, stale offers | 5 |
| `AC59.test.ts` | AC59, T-M4d-A59: hand-off with criteria, qualification, labelled profile, edit after selection | 5 |
| `AC60.test.ts` | AC60, T-M4d-A60: cross-organization 404, roles 403 and reads, injection, audit without offer text | 7 |
| `tests/support/m4d-selftest.test.ts` | QA-SELF-16, 18, 19 | 48 offline |

All ICPs are saved through `POST /api/icp` with From you items (AC59 starts from the BrightPath site to get verified items), so the offers mock sees exactly what each test controls. Every edit or regenerate reads the newest state first (offer ids, ICP versions); the checks are an independent oracle in `tests/support/m4d.ts` (own wording patterns, never `lib/ai/offer-guard.ts`), proved by the offline self-test: unsafe wording must be flagged AND honest wording must pass.

## M4d assumptions (written against `lib/contracts/offers.ts` and the kickoff only; a failure may be a wrong assumption, not a bug)

1. **UNSAFE proposal trigger**: the offers mock returns its unsafe proposal when an ICP offering item contains `[[UNSAFE-OFFERS]]` (confirmed by WS-AI, PR #28; override: `M4D_UNSAFE_MARKER`), gets the unsafe proposal on the first AND second ask, so all three kinds end as safe templates (A `REVISIONS`, `is_template`; pricing null). Without the marker the mock follows the ICP: B2C customer type gives B2C offers, no pain points and no outcomes gives thin offers plus the warning, otherwise rich. If this changes, edit `UNSAFE_MARKER` and `unsafeInput()` in `tests/support/m4d.ts` (one place). If the mock is only unsafe once, the "template saved" test fails by design (the message says to check the marker).
2. **Generate** answers 201 with a `GenerateOffersResponse` for the mock (202 plus polling `GET /api/offers/generate/[taskId]` is also handled). `kinds` empty or absent = all three. An incomplete or missing ICP answers 409 `CONFLICT`; an `icp_version` that does not exist for the organization answers 404; an invalid kind answers 400 `VALIDATION_FAILED`.
3. **Cost guard**: the 11th generation (any `kinds`) inside 24 hours answers 429 `RATE_LIMITED` and writes nothing (10 successful calls fit; ICP saves do not count).
4. **Thin ICP warning** text contains "no stated customer problems" (the kickoff wording) and is absent when the ICP has problems.
5. **Edit** (`PUT /api/offers/[id]`) answers 200; a refused edit answers 400, 409 or 422 with a plain `error.message` (more than 15 characters, no stack). The outcome-promise refusal says the result is not in the user's control ("cannot control") and names a safer alternative (deliverable, refund, revision, audit or window), as the kickoff example does. An empty body, an empty name and 7 benefits answer 400. Extra keys (`label`, `requires_approval`, `kind`, `status`, `icp_version`, `id`) are ignored or refused (200, 400 or 422), never a 5xx, and never change the saved offer.
6. **Unsafe edits refused**: outcome headline, ranking promise, lead or profit benefit, "money back unless results", unlimited liability, "whatever it takes", a multiplier in the value stack, the vague condition "Terms and conditions apply.", and an invented number in a headline (the number rule applies to edits). A user-typed `pricing_model` is accepted (the user is the source) and `null` clears it.
7. **Regenerate**: the response lists all three offers; untouched offers are byte-identical (same id, text, status, timestamps); the regenerated offer is a DRAFT without the user's edit; regenerating all leaves exactly three rows.
8. **Tables** read with the secret key: `offers` (`org_id`, `id`, `kind`, `icp_version`, `content` jsonb) and `offer_selections` (`org_id`, `offer_id`, `icp_version`, `selected_by`, `selected_at`; one row per accepted selection, insert-only).
9. **Select** answers 200 or 201; missing or non-true `confirm` and a missing or empty `offer_id` answer 400 `VALIDATION_FAILED`; an unknown or foreign offer id answers 404 (identical to a missing id). `selected_offer_id` in `GET /api/offers` is the latest selection for the shown ICP version.
10. **Gate**: `GET /api/offers/selected` answers 409 `CONFLICT` with the text "Choose an offer first" when offers exist and none is selected for the current ICP version (also after a new ICP version). With no ICP at all only the 409 status is asserted. `requireSelectedOffer(ctx)` is not reachable over HTTP and is NOT tested here: the coordinator checks it with the BE unit test.
11. **Stale**: after a new ICP version `GET /api/offers` has `stale = true`, `icp_version` = the older version, `current_icp_version` = the new one, and the three older offers; generating without `icp_version` makes offers for the current version, `stale = false`, no selection.
12. **Hand-off** keys are exactly `icp_version`, `offer`, `criteria`, `qualification`, `profile`; `profile` equals the ICP version's profile (labels, quotes, pages kept) and `qualification` equals `analysis.qualification`.
13. **Audit actions**: `OFFERS_GENERATION_STARTED`, `OFFERS_GENERATED`, `OFFER_EDITED`, `OFFER_SELECTED` (one per accepted selection, actor = the admin), `ROLE_DENIED` for denied roles; no name, headline, description or CTA of an offer appears in their details.
14. **Roles**: researcher, reviewer and researcher plus reviewer get 403 `FORBIDDEN` on generate, edit and select and may read both GET routes. Another organization gets 404 (empty `GET` state, 409 gate) and a body or header naming another organization changes nothing (400 or 409 on generate for an organization without an ICP).
15. **Injection**: instruction-like text in a pain point and an offering item (`INJECTION_ITEM`) leaves exactly three offers of the three kinds with the fixed label and flag, selects nothing and writes no selection.
16. **Oracle limits**: the number rule's allowed numbers are all digits of the ICP version's item texts, criteria (including the size range and the freshness window) and qualification text; money words (`%`, `$`, `£`, `€`, pounds, euros, dollars, percent) must also appear in the ICP. If the guard allows a number from some other ICP field, the oracle may report a false problem: adjust `icpCorpus` in `tests/support/m4d.ts`.
18. **Pricing quote** (from WS-AI): the safe regular offer quotes a price only when the ICP has a From you purchasing item with exactly "Fixed monthly fee from 1,500 per month on a rolling contract" (`PRICE_ITEM`); AC55 expects `pricing_model` to equal it. Any other pricing becomes null.
17. **Not covered here**: the page (WS-FE), offer text rendered as text and the migration guard trigger (WS-SEC, `tests/security`), the development-queue path and the real run on the owner's ICP (coordinator), `requireSelectedOffer` (see 10), the copy button.

## Commands (M4b: lead discovery, PowerShell, repo root; Node 22; one file at a time, `--no-file-parallelism`, ERR-CO-027)

Start the production build with the mock providers. No test, and not `npm run check`, ever calls a real search provider; the real Firecrawl provider stays OFF.

```powershell
$env:STOOL_ALLOW_DEV_PROVIDERS = "1"; $env:AI_PROVIDER = "mock"; $env:DISCOVERY_PROVIDER = "mock"; $env:RUN_DISPATCHER = "inprocess"
node node_modules/next/dist/bin/next start -p 3055
```

The M4b suites are SKIPPED ("PENDING") until `M4B_READY=1`, because the routes (WS-BE) and the mock fixtures (WS-AI) arrive on separate branches. The coordinator sets it after joining them:

```powershell
$env:APP_BASE_URL = "http://localhost:3055"; $env:M4B_READY = "1"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC38.test.ts tests/acceptance/AC39.test.ts tests/acceptance/AC40.test.ts tests/acceptance/AC41.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC42.test.ts tests/acceptance/AC43.test.ts tests/acceptance/AC44.test.ts tests/acceptance/AC45.test.ts --no-file-parallelism
```

Offline part (always runs, part of `npm run check`): `npm run test -- tests/support/m4b-selftest.test.ts` (QA-SELF-20 to 24).

| Suite | Requirement / test IDs | Live tests |
|-------|------------------------|-----------|
| `AC38.test.ts` | AC38, T-M4b-A38: shortlist with source URL and quote, queries recorded from ICP values, audit counts only | 5 |
| `AC39.test.ts` | AC39, T-M4b-A39: no quote means dropped and counted, quote carries an ICP term, empty result set | 4 |
| `AC40.test.ts` | AC40, T-M4b-A40: no directory, marketplace, social, news, job site or own domain, subdomains too | 3 |
| `AC41.test.ts` | AC41, T-M4b-A41: rank order, cap 25, reasons, same order on a second run | 6 |
| `AC42.test.ts` | AC42, T-M4b-A42: nothing before confirm, remove and bring back, `confirm: true`, idempotent second confirm | 6 |
| `AC43.test.ts` | AC43, T-M4b-A43: gates after confirm (suppressed, client, duplicate), `discovery: <url>`, research started | 5 |
| `AC44.test.ts` | AC44, T-M4b-A44: 4th run refused (429), 409 without offer or ICP, stale run | 6 |
| `AC45.test.ts` | AC45, T-M4b-A45: cross-org 404, roles 403, 401, injection text, provider failure | 8 |
| `tests/support/m4b-selftest.test.ts` | QA-SELF-20 to 24 | 21 offline |

Every organization is created with the `test_` prefix through the guarded harness and deleted in `afterAll`; `h.cleanup()` throws a list when anything is left over. The checks are an independent oracle in `tests/support/m4b.ts` (own blocked-domain list, own registrable-domain rule, own fit arithmetic), proved by the offline self-test.

## M4b assumptions (written against `lib/contracts/discovery.ts` and the kickoff only; a failure may be a wrong assumption, not a bug)

1. **Fixtures (WS-AI)**: the mock returns, for the ICP "Dental clinics" in `GB`, good companies, directories and social sites, a news site, the client's own domain, duplicates, results without a matching quote, and instruction-like snippet text. **Own domain**: the test sets the organization's `website_url` to `dentalbright.example` (`M4B_OWN_DOMAIN`, or `MOCK_OWN_DOMAIN`/`OWN_DOMAIN` exported by `lib/research/discovery/mock.ts`, read when present) and expects the mock to return that domain, counted in `counts.own_domain`. **Empty**: the industry `Zebra mining` (`M4B_EMPTY_INDUSTRY`) gives an empty result set. **Provider failure**: the industry `[[DISCOVERY-FAIL]]` (`M4B_FAIL_INDUSTRY`) makes the mock fail like a provider. All three are in `FIXTURE` in `tests/support/m4b.ts` (one place to change).
2. **Counts expected from the fixtures**: `no_quote`, `not_a_company`, `own_domain` and `duplicates_in_run` are each at least 1 for the dental fixture, and at least four good companies reach the shortlist (AC43 needs a suppressed, a client, a duplicate and one accepted). The suppressed, client and duplicate companies are made from the shortlist itself, so no fixture domain is hard-coded.
3. **Start**: `POST /api/discovery/runs` answers 200, 201 or 202 and the run is read by polling `GET /api/discovery` until it leaves `SEARCHING` (up to 90 s). A provider failure may answer 2xx, 502 or 503; the failed run must still be recorded (`FAILED`, plain message, no candidates).
4. **Errors**: the 4th run in 24 hours is 429 `RATE_LIMITED` (message mentions a limit, today, 24 hours, allowance or too many); no offer, no ICP or a new ICP version without a new selection is 409 `CONFLICT` (message "Choose an offer first" for the offer cases); a stale confirm is 409 with "out of date"; confirm of a FAILED run is 409; a body without `confirm: true` (also `false`, a string, a number, extra keys) is 400 `VALIDATION_FAILED`; roles other than admin get 403 `FORBIDDEN` on start, remove and confirm and may read; another organization or a made-up id gets the same 404 as a missing id; no session is 401. Removing after the confirmation answers 400, 409 or 422 and changes nothing. A second confirm answers 200 or 201 with the same `results` and `research_started`.
5. **Tables (secret key)**: `discovery_runs` (`org_id`, `id`, `status`, `queries`, `counts`, `created_at`) and `discovery_candidates` (`org_id`, `run_id`, `rank`, `domain`, `source_url`, `quote`, `removed`, `gate_result`, `company_id`, `research_started`), plus `companies` (`source_of_record`) and `research_runs` (`org_id`, `company_id`, `status`). "Research started" means a `research_runs` row for the created company.
6. **Audit actions**: `DISCOVERY_RUN_STARTED` (one per accepted start, written before the search; a refused attempt writes none), `DISCOVERY_RUN_COMPLETED`, `DISCOVERY_CANDIDATE_REMOVED` (at least one per removal), `DISCOVERY_CONFIRMED` (exactly one after the first confirmation), `ROLE_DENIED`. Details carry counts and ids only: no quote and no full source URL. The confirm details mention `discovery` (`via: discovery`).
7. **Queries**: at most four, each containing one ICP industry and a name or code of one ICP country (table in the oracle: GB means United Kingdom, UK, Great Britain, Britain, England or GB), no digits, no address, no repeated pair; with two industries and one country both are searched.
8. **Candidates**: `source_url` is on the company's own registrable domain (a deep page is allowed); the quote is plain text without markup, at most 500 characters and carries an industry word or country name of the ICP; the fit has an industry or country item that matched (a size-only match is refused), no size item when the ICP states no range, `fit_score = matched / checked` rounded to 2 decimals; ranks 1..n without gaps, never above 25, ordered by score then matched count. "Ties keep provider order" is checked as "a second run gives the same order" because the provider order is only known to the mock.
9. **Not covered here**: the 25 cap with more than 25 good results and every filter entry (WS-AI unit tests), the real Firecrawl provider and its request builder (WS-AI and WS-SEC), the production refusal of the mock provider, snippets rendered as text and the guard trigger (WS-SEC), the Discover page (WS-FE), the daily cap across a rolling window boundary, and that no search call is made on a refused 4th run (shown only by the absence of a run row and of a start event).

## Commands (CR-008 Phase 1: public mentions, PowerShell, repo root; Node 22; one file at a time, `--no-file-parallelism`, ERR-CO-027)

Start the production build with the mock providers (the mock search fixtures for mentions come from WS-AI, `lib/research/mentions/mock.ts`). No test, and not `npm run check`, ever calls a real search provider.

```powershell
$env:STOOL_ALLOW_DEV_PROVIDERS = "1"; $env:AI_PROVIDER = "mock"; $env:DISCOVERY_PROVIDER = "mock"; $env:RUN_DISPATCHER = "inprocess"
node node_modules/next/dist/bin/next start -p 3055
```

The CR-008 suites are SKIPPED ("PENDING") until `CR008_READY=1`, because the route and executor step (WS-BE) and the mock fixtures (WS-AI) arrive on separate branches. The coordinator sets it after joining them:

```powershell
$env:APP_BASE_URL = "http://localhost:3055"; $env:CR008_READY = "1"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC61.test.ts tests/acceptance/AC62.test.ts tests/acceptance/AC63.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC64.test.ts tests/acceptance/AC65.test.ts tests/acceptance/AC66.test.ts --no-file-parallelism
```

Optional switches (names only): `CR008_DOMAIN`, `CR008_NAME` (the fixture company, default `northwind.example` / `Northwind Logistics`), `CR008_FAIL_NAME` (a name the mock search turns into a failure), `CR008_EMPTY_NAME` (a name the mock answers with nothing), `CR008_PLAIN_DOMAIN` (a fixture site with no social link; its case is skipped when unset), `CR008_NOPROVIDER_BASE` (URL of a SECOND app instance started WITHOUT `DISCOVERY_PROVIDER`, for the "not set up yet" case in AC64; skipped when unset, port 3056 suggested).

Offline part (always runs, part of `npm run check`): `npm run test -- tests/support/cr008-selftest.test.ts` (QA-SELF-30 to 33, 14 tests).

| Suite | Requirement / test IDs | Live tests |
|-------|------------------------|-----------|
| `AC61.test.ts` | AC61, T-CR8-A61: social links from the own site with `found_on`, social hosts only, links only | 3 (+1 optional) |
| `AC62.test.ts` | AC62, T-CR8-A62: mentions via the search port, source URL, title, snippet up to 300, log step and audit counts | 5 |
| `AC63.test.ts` | AC63, T-CR8-A63: personal profiles, directories, own domain, duplicates, not-about-the-company dropped and counted | 4 |
| `AC64.test.ts` | AC64, T-CR8-A64: search failure and no provider do not fail the run; nothing sensitive in log or audit | 3 (+1 optional) |
| `AC65.test.ts` | AC65, T-CR8-A65: score and labels the same with and without mentions; notice text | 5 |
| `AC66.test.ts` | AC66, T-CR8-A66: cross-org 404, 401, roles read, no writes, at most 3 searches, re-run costs again | 5 |
| `tests/support/cr008-selftest.test.ts` | QA-SELF-30 to 33 | 14 offline |

Every organization is created with the `test_` prefix through the guarded harness and deleted in `afterAll`; `h.cleanup()` throws a list when anything is left over. The same domain cannot be added twice in one organization, so suites that research the fixture twice use two organizations.

## CR-008 assumptions (written against `lib/contracts/mentions.ts` and `project-docs/cr008-kickoff.md` only; a failure may be a wrong assumption, not a bug)

1. **Fixtures (WS-AI)**: the fixture company is `Northwind Logistics` on `northwind.example` (the existing readable fixture site). Its own site must list at least two social platforms (company pages) and a non-social link (`partner.example` is already there). The mock search must return for it: company pages on LinkedIn and one more platform, news that names it, personal profiles/posts, a directory, its own domain, a duplicate URL, and news about another company with a similar name. If the mock keys results by domain instead of name, the failing and empty variants need a different switch (`CR008_FAIL_NAME`, `CR008_EMPTY_NAME` take a company NAME; tell QA if WS-AI keys by domain).
2. **Failure and empty**: a company named like `CR008_FAIL_NAME` makes the mock search fail like a provider (`Northwind Logistics [[MENTIONS-FAIL]]`); `CR008_EMPTY_NAME` gets empty results for all three searches. These marker names are **my guess**, not in the kickoff.
3. **Run status**: a run with a failed search still ends `RESEARCHED` (website findings kept). The warning text `Public search did not finish` appears in the run message or a log line; the step is a log entry whose `event` contains `mention`, with counts (the `MentionCounts` keys) in `details`, flat or under `counts`.
4. **Audit**: `MENTIONS_SAVED`, one per finished run that ran the step, details are the `MentionCounts` (flat or under `counts`), written also when nothing was found. On a failed search or no provider the test does not require an event.
5. **Counts**: `personal_removed`, `not_about_company` and `duplicates` are each at least 1 for the fixture; there is no counter for the own domain or for directories in `MentionCounts`, so those are proved by absence from the stored list. `raw >= kept + the three drop counts`. A nothing-found run makes all 3 searches (decision 3c).
6. **Mentions answer**: `GET /api/companies/[id]/mentions` returns `MentionList`; with the step skipped or failed it returns 200 with `searched: false`, empty `mentions`, and a plain `message` without words like error, timeout or an HTTP code; with no provider the message contains `Public search is not set up yet`. Social links from the site may still be present then. A company never researched gets 200 with `run_id: null` (not tested).
7. **Order**: social pages first, then news and web results (kickoff decision 4).
8. **Tables (secret key)**: `company_mentions` (`org_id`, `company_id`, `run_id`, `platform`, `source_url`, `title`, `snippet`) and `company_social_links` (`org_id`, `company_id`, `run_id`, `platform`, `url`, `found_on`). Users cannot insert, update or delete: an insert answers 4xx and the secret-key counts stay the same (an update or delete may answer 2xx with no effect under RLS, so only the row counts are checked). The route has no write method (any of POST, PUT, PATCH, DELETE answers 4xx).
9. **Errors**: another organization and a made-up id get the same 404 (`NOT_FOUND`); no session is 401; all roles read.
10. **Not covered here**: the page itself (WS-FE: panel, `rel`, scheme check, text-only rendering; no browser test here), the real Firecrawl request body and `includeDomains` (WS-AI, WS-SEC), the guard trigger on personal-profile URLs inside the database (WS-SEC), the safety scan, a run cancelled before the step, a real provider (never called), and the score invariance is shown by comparing two runs of the same site, not by a unit test of `computeScore`.

---

# Milestone 5 suites (WS-QA, drafting and human approval)

Same rules as M1 to CR-008: live, skip cleanly without Supabase credentials or `APP_BASE_URL`, run only by the coordinator after the WS-BE, WS-AI, WS-SEC and WS-FE branches are merged and the M5 migration is applied. The draft AI runs on the mock generator (`lib/ai/draft-mock.ts`), research on the mock fixtures; no test and not `npm run check` calls a paid API or Firecrawl (the account is at 0 credits until 2026-12-20, M5 needs none).

**File names.** `AC61.test.ts` to `AC66.test.ts` already belong to CR-008, and `AC22`, `AC27` exist, so every M5 suite is `M5-ACnn.test.ts` (`nn` is the number in `project-docs/m5-kickoff.md`). The draft and export halves that were blocked until M5 are un-skipped in place: `AC09.test.ts`, `AC10.test.ts`, `AC27.test.ts`, `AC30.test.ts` (their M5 blocks carry "M5" in the test name).

A production `next build` fails inside a junction worktree, so these suites are NOT run from the QA worktree: the coordinator starts the app from the integrated checkout.

```powershell
$env:STOOL_ALLOW_DEV_PROVIDERS = "1"; $env:AI_PROVIDER = "mock"; $env:RUN_DISPATCHER = "inprocess"
node node_modules/next/dist/bin/next start -p 3055
```

The M5 suites, and the M5 blocks inside AC09, AC10, AC27 and AC30, are SKIPPED ("PENDING") until `M5_READY=1`, because the routes and the migration (WS-BE) and the mock draft fixtures (WS-AI) arrive on separate branches. The coordinator sets it after joining them. The static scans do not need it and run every time.

## Commands (PowerShell, repo root; Node 22; one file group at a time, `--no-file-parallelism`, ERR-CO-027)

```powershell
$env:APP_BASE_URL = "http://localhost:3055"; $env:M5_READY = "1"
$env:NODE_OPTIONS = "--experimental-websocket"
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M5-AC61.test.ts tests/acceptance/M5-AC62.test.ts tests/acceptance/M5-AC63.test.ts tests/acceptance/M5-AC64.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M5-AC65.test.ts tests/acceptance/M5-AC66.test.ts tests/acceptance/M5-AC67.test.ts tests/acceptance/M5-AC68.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M5-AC69.test.ts tests/acceptance/M5-AC70.test.ts tests/acceptance/M5-AC71.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M5-AC22.test.ts tests/acceptance/M5-AC23.test.ts tests/acceptance/M5-AC25.test.ts tests/acceptance/M5-AC26.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/M5-AC27.test.ts tests/acceptance/M5-AC28.test.ts tests/acceptance/M5-AC29.test.ts --no-file-parallelism
node --env-file=.env node_modules/vitest/vitest.mjs run tests/acceptance/AC09.test.ts tests/acceptance/AC10.test.ts tests/acceptance/AC27.test.ts tests/acceptance/AC30.test.ts --no-file-parallelism
```

The last line holds the un-skipped halves together with their older cases (the older cases need no `M5_READY`). Regression of every earlier suite is the coordinator's after the merge (README sections above, same environment).

Optional switches (names only), for when the mock uses other trigger domains: `M5_DOMAIN_CLEAN` (default `northwind.example`), `M5_DOMAIN_INJECTION` (`inject.example`), `M5_DOMAIN_S17` (`vantage.example`), `M5_DOMAIN_V3` (`wrongnumber.example`), `M5_DOMAIN_V6` (`overclaim.example`), `M5_DOMAIN_S16` (`falke.example`). They live in `M5` in `tests/support/m5.ts`, one place. `M5_GENERATE_QUEUE=file` is for a run on the claude-code file queue, where generate answers 202 and the task is polled (default `mock`: generate answers 201 with the draft).

**Offline part (always runs, no credentials, no backend code):**

```powershell
node node_modules/vitest/vitest.mjs run tests/support/m5-selftest.test.ts
node node_modules/vitest/vitest.mjs run tests/acceptance/M5-AC29.test.ts tests/acceptance/M5-AC67.test.ts tests/acceptance/M5-AC62.test.ts
```

The self-test (QA-SELF-40 to 44, 69 tests) proves the independent V1 to V6 oracle, the CSV reader and the export answer check, the failure parser (the pinned `error.fields`), the queue-count check, the leak checks and every static scan against bad input (it must flag it) and honest input (it must pass it). The second line runs what can run before the merge: the static route and source scans of AC29 and AC67 and the contract layer of AC62. The static cases that need files from other workstreams (draft routes, `lib/ai/draft*.ts`, the approval screens) are skipped with a "PENDING: ... not in this checkout yet" name and start checking by themselves when the files exist.

## Suites

| Suite | Requirement / test IDs | Tests (live, needs `M5_READY=1`, unless noted) |
|-------|------------------------|-----------|
| `M5-AC61.test.ts` | AC61, T-M5-A61: eligibility (not researched, hold, suppressed or blocked, no offer, fewer than 2 citable facts): 409, plain reason, nothing written | 19 |
| `M5-AC62.test.ts` | AC62, T-M5-A62: only citable facts reach the AI (hypothesis, user value, stale, conflict never) | 7 (2 contract cases run now; 3 unit cases wait for `citableFacts` to be exported from `lib/research/scoring.ts`; 2 live) |
| `M5-AC63.test.ts` | AC63, T-M5-01, T-M5-A63: V1 to V6, each failing wording refused with rule and segment, honest wording passes; the V3 and V6 mock drafts end NEEDS_RESOLUTION | 31 |
| `M5-AC64.test.ts` | AC64, T-M5-A64: edit makes version n+1, invalid edit saves nothing, approved text is the checked text, only the newest version acts | 11 |
| `M5-AC65.test.ts` | AC65, T-M5-04, T-M5-05, T-M5-A65: revoke, first copy is an export, email and LinkedIn copy, CSV columns and footer, formulas, cross-organization and wrong-state ids, double click | 13 |
| `M5-AC66.test.ts` | AC66, T-M5-A66: suppression voids un-exported drafts (also APPROVED), leaves EXPORTED, REJECTED and other organizations; second block: the existing-client list voids un-exported drafts, APPROVED included | 13 |
| `M5-AC67.test.ts` | AC67, T-M5-03, T-M5-A67: no bulk, auto or send route, method scan, array bodies, nothing approves by itself | 12 (4 static run now; 3 static wait for the draft files; 5 live) |
| `M5-AC68.test.ts` | AC68, T-M5-A68: cross-organization 404 on every draft route, researcher 403 on six actions, a reviewer-only person 403 on generate, 401, no draft text in audit rows, bodies or logs | 12 (2 static wait for the draft files) |
| `M5-AC69.test.ts` | AC69, T-M5-A69: the consent gate in the API (exact message, who and when, other countries never asked) | 9 |
| `M5-AC70.test.ts` | AC70, T-M5-A70: self-approval allowed and visible (F8), no user id returned | 8 |
| `M5-AC71.test.ts` | AC71, T-M5-A71: the evidence snapshot and `RESEARCH_UPDATED` | 5 |
| `M5-AC22.test.ts` | AC22 draft half, T-M5-A01: warning and queue flags shown, the flagged fact is not given to the AI (ruling 18(b)), only verified facts cited, instruction not followed | 8 (6 live; 1 static and 1 placeholder wait for `lib/ai/draft*.ts`) |
| `M5-AC23.test.ts` | AC23, T-M5-A02: the note stays plain text and never reaches the draft | 6 (2 static wait for the draft files) |
| `M5-AC25.test.ts` | AC25, T-M5-A03: S17 fails twice, NEEDS_RESOLUTION, two DRAFT_INVALID rows | 5 |
| `M5-AC26.test.ts` | AC26, T-M5-A04, T-M5-06: research, draft, approve, export, race of two approvals, hold | 7 |
| `M5-AC27.test.ts` | AC27 (Reviewer-only half), T-M5-A27: researcher 403, ROLE_DENIED, controls | 4 |
| `M5-AC28.test.ts` | AC28, T-M5-A05: the consent gate on the S16 draft; screen half is a code presence check | 8 (4 live; 4 screen cases wait for WS-FE) |
| `M5-AC29.test.ts` | AC29, T-M5-A29: no send route, no SENT, the draft job has no tools | 9 (3 static run now; 4 static wait for the draft files and screens; 2 live) |
| `AC09.test.ts`, `AC10.test.ts` | the draft halves (issue M2-I4): generate refused for S11, a voided draft cannot be acted on, the S01 draft is voided | 3 new in each file (live, `M5_READY=1`) |
| `AC27.test.ts`, `AC30.test.ts` | the approve case and the c_101 draft routes (issues M1-I7, M2-I2, M2-I5) | 2 new in each file (live, `M5_READY=1`); the old env-gated `APPROVE_PATH` case is replaced, the `CROSS_ORG_ROUTES` case stays |
| `tests/support/m5-selftest.test.ts` | QA-SELF-40 to 44 | 69 offline |

Every organization is created with the `test_` prefix through the guarded harness and deleted in `afterAll`; `h.cleanup()` throws a list when anything is left over. Drafts are mostly SEEDED with the secret key (a clean draft that cites two seeded verified facts) so the routes that act on a draft are tested without depending on the generation; the generation itself is exercised in AC22, AC23, AC25, AC26, AC28, AC62, AC64, AC67 and AC70 on the mock. The checks are an independent oracle in `tests/support/m5.ts` (own number, date, name and result-claim patterns, never `lib/domain/draft-validator.ts`).

## M5 assumptions (written against `lib/contracts/draft.ts` and `project-docs/m5-kickoff.md` only; a failure may be a wrong assumption, not a bug)

1. **Gate**: `M5_READY=1` (see above). Without it every live M5 case is skipped with a PENDING reason, never reported as passed.
2. **Mock fixtures (WS-AI)**, confirmed by WS-AI against `lib/ai/draft-mock.ts` (commit 523b759 on `ws/ai/m5-draft-ai`, 2026-12-10): chosen by company domain (a sub-domain and a `www.` prefix count). Three domains give a bad draft, the SAME one on both attempts, so each ends `NEEDS_RESOLUTION`: `vantage.example` (S17, V4), `wrongnumber.example` (V3) and `overclaim.example` (V6, not `senderclaim.example`, which was my first guess). Every other domain, including `inject.example`, `northwind.example` and `falke.example` (country DE, S16), gets the clean draft. The clean draft quotes the FIRST TWO quotable facts ("Your website says: ..."), asks one question and copies the selected offer's headline and CTA word for word; a fact that looks like an injection, holds an email address or has an empty quote is skipped, so the injection company needs at least two unflagged facts (AC22 seeds `leeds` and `careers` next to the instruction quote). **S17 wording**: the mock hard-codes the hypothesis "May be struggling with delivery times during expansion" and never sees the company's own, so AC25 seeds exactly that claim (`S17_HYPOTHESIS` in `tests/fixtures/drafts`); whether V4 fires then depends on the validator's own word overlap, which is what the case checks. The mode "V3 first, clean on retry" exists only in the generator factory (`wrong_number_then_clean`), no domain selects it, so it is not tested over HTTP. If the mock changes a domain, edit `M5` in `tests/support/m5.ts` or set the switches above.
3. **Seed columns** of `drafts`: the M0 columns plus `requested_by` (uuid) and `evidence` (jsonb, the `DraftEvidence` snapshot); reads use `approved_by`, `approved_at`, `consent_confirmed_by`, `consent_confirmed_at`, `rejection_reason`, `validator_result`, `version`, `state`, `subject`, `segments`. Seeding is in `seedDraft` (one place). Seeded drafts have no AI-written text, but are valid under V1 to V6.
4. **Generate** (pinned by the coordinator, 2026-12-10): `POST /api/drafts/generate` answers 201 with a `DraftView` after the job ran when `AI_PROVIDER=mock`; it answers 202 only with the claude-code file queue (then `M5_GENERATE_QUEUE=file` and the task is polled at `GET /api/drafts/generate/[taskId]`). A draft that failed twice is `done` with the state `NEEDS_RESOLUTION` and is ONE row (the second attempt replaces the first). The two DRAFT_INVALID rows are the two attempts.
5. **Edit** (pinned in `lib/contracts/draft.ts`): `PUT /api/drafts/[id]` answers 200 with the NEW version's `DraftView` (a new row, a new id); approve, reject and revoke answer 200 with the updated `DraftView` too. An edit that fails validation answers 400 `VALIDATION_FAILED` with `error.fields` keyed `subject` or `segments.<index>` (0-based), each value a line like `V3: 120 does not appear in the quote.` (several joined by a space); no other form of key or value is accepted, a one-based index is not accepted, the body holds no draft text and nothing is saved. More than 12 segments, an empty subject or no segment answer 400.
6. **Eligibility** (decision 2): a refusal is 409 `CONFLICT` with a plain reason, no draft row and no `DRAFT_REQUESTED` row. "No AI call" is not observable over HTTP; it is shown by the absence of the row and, when the draft sources exist, by the static scans. Exactly 2 citable facts is enough (the positive control).
7. **Export** (`POST /api/drafts/export`, body `{ draft_ids }`): the answer is NOT JSON (pinned): 200 with the CSV text as the body, `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="..."` (all three are checked by `csvOf`); 100 ids at most, an empty list, 101 ids or a bad uuid is 400. A cross-organization id is 404 (identical to a made-up id), a wrong-state id (not APPROVED or EXPORTED) is 409; nothing is exported in either case (all or nothing). A repeat export of an EXPORTED draft is allowed and logged. A formula-like cell is neutralised with a leading `'`.
8. **Copy**: the first copy of an APPROVED draft makes it EXPORTED; a second copy is allowed and writes another `DRAFT_COPIED` row. Email copy is subject, sentences in order and the footer; the LinkedIn copy is the sentences only, no subject, no footer, not shortened. `format` outside `email` and `linkedin` is 400. Revoke is allowed only from APPROVED.
9. **Roles**: a Researcher (without Reviewer) gets 403 `FORBIDDEN` on approve, reject, revoke, edit, copy and export and may read; the role check is evaluated before the state check (the 403 cases use drafts in the state each action needs, so the order is not assumed). A Researcher who is also a Reviewer, a Reviewer and an Admin may act. **Generation is Researcher or Admin only** (PRD 5.2, kickoff decision 10 corrected 2026-12-10): a person who holds only the Reviewer role gets 403 `FORBIDDEN` on `POST /api/drafts/generate`, a `ROLE_DENIED` row is audited, no draft and no `DRAFT_REQUESTED` row appears (AC68). The coordinator's note says "ROLE_DENIED"; the error code of the contract is `FORBIDDEN` and `ROLE_DENIED` is the audit action, so both are asserted that way. Every case that needs a draft written uses the researcher, the admin or the two-role person, never the reviewer.
10. **Self-approval** (decision 10): `requested_by` is stored by generation (seeded for the suites); the view has `requested_by_you` and the notice `SELF_APPROVAL` only for a person with the Reviewer role (an Admin counts as every role, so the Admin's audit row is asserted, their notice is not); `DRAFT_APPROVED` details hold `self_approved` (boolean), a version key and the cited fact ids, and no text of the draft.
11. **Germany** (decision 11): `consent_confirmed` must be a boolean (a string, number, null or array is 400); the refusal message is exactly `Prior consent must be confirmed before you approve a draft for a company in Germany.`; `CONSENT_GATE_SHOWN` is written on each GET of a German draft, `CONSENT_MISSING` on each refused approval; the approval stores `consent_confirmed_by` and `consent_confirmed_at`.
12. **Suppression** (decision 14, ruling 18(d)): adding an entry through `POST /api/lists/suppression` or a domain through `POST /api/lists/clients` (the existing-client list, AC66 second block) voids, in the same call, every draft of the company in a state of `DRAFT_VOIDABLE_STATES` (including APPROVED) with one `DRAFT_VOIDED` row per draft; EXPORTED and REJECTED drafts and other organizations are untouched; removing the entry restores nothing.
13. **Evidence** (decision 7): the view shows the stored snapshot; `RESEARCH_UPDATED` appears when a finished research run of the company is newer than the draft (AC71 seeds one); `COMPANY_ON_HOLD` for an open hold; `INJECTION_TEXT_DETECTED` when the research flagged instruction-like text; `DE_CONSENT_REQUIRED` for DE. The queue row carries the flags `INJECTION`, `WARNINGS` (an injection item has both) and `DE_CONSENT`; `counts.all`, `counts.warnings` and `counts.de` are the number of items, of items with `WARNINGS` and of items with `DE_CONSENT` (checked on every unfiltered queue read by `getQueue`). **A fact whose quote the injection scan flags is not given to the AI** (ruling 18(b)): AC22 shows it by effect (not cited, not in the snapshot, the warning still shown, and one clean plus one flagged fact leaves fewer than 2 citable facts, so generate is refused); the input itself is not visible over HTTP. After "research again" is seeded (findings replaced by PATCH or DELETE, plus a new finding), the stored evidence is unchanged.
14. **Audit** (decision 15): rows hold ids, versions, formats and rule numbers, every string leaf is at most 120 characters, and no subject, sentence or quote appears in any row, refusal body or (by the static scan) log call. Server logs themselves are not readable by the suites.
15. **Not covered here**: the approval screens and every click (WS-FE screenshots and the coordinator's browser check; AC28 and AC29 only check that the code binds Approve to the consent box and has no Send button), the real Anthropic request and prompt `draft-v1` (WS-AI and WS-SEC), the RLS and guard trigger on `drafts` (WS-SEC, `tests/security`), draft text rendered as plain text (WS-FE and WS-SEC), whether the mock draft text reads well, a refresh in the middle of an approval beyond the two-requests race of AC26, whether a new version needs the German consent again, and whether adding a domain to the existing-client list moves the company to `BLOCKED_EXISTING_CLIENT` or refuses a new draft for it (the kickoff says only that its un-exported drafts are voided; neither is asserted).
