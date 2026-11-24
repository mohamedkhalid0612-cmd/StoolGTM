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

