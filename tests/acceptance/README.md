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
