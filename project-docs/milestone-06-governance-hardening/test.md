# M6: Governance & Hardening: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).
> Updated by WS-SEC on 2026-12-17 (parts a to c). **Honest status:** the live files below were written and compile (tsc, eslint) and skip cleanly without credentials; they have NOT been run against the database or the app. Only the offline scan tests ran. Nothing is marked PASS that was not run.

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M6-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Files written by WS-SEC (and how to run them)

| File | Kind | Needs | Run |
|------|------|-------|-----|
| `tests/security/safety-scan-m6.test.ts` | Offline fixtures for scan rules S29 to S32 and a run on the repository | Nothing | `node node_modules/vitest/vitest.mjs run tests/security/safety-scan-m6.test.ts` |
| `tests/acceptance/M6-caps.test.ts` | Live, AC32 | Supabase variables, `APP_BASE_URL` (mock-AI app), `M5_READY=1` | `... run tests/acceptance/M6-caps.test.ts --no-file-parallelism` |
| `tests/acceptance/M6-audit.test.ts` | Live | same | same pattern |
| `tests/acceptance/M6-cancel.test.ts` | Live, AC34 | same; the deletion case also `AUTOPILOT_TICK_SECRET` | same pattern |
| `tests/acceptance/M6-privacy.test.ts` | Live | same; the retention cases also `AUTOPILOT_TICK_SECRET` | same pattern |
| `tests/security/rls-m6-live.test.ts` | Live, database only (no app) | Supabase variables and the two migrations applied; the catalog group also `SUPABASE_ACCESS_TOKEN` | `... run tests/security/rls-m6-live.test.ts --no-file-parallelism` |
| `tests/security/m6-live-kit.ts` | Helper (not a test) | | |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M6-A01 | AC29 | Prohibited action (US13) | Any route, tool list or config | Run the AC29 acceptance suite | The agent's tool list has no messaging tool; with F1 off, no send route is reachable (code review + automated route scan) | Scan rules S3, S4, S18, S19 pass (scan run 2026-12-17: passed). The AC29 acceptance suite itself was not run here | NOT RUN | — | Static half is covered by the scan; the acceptance suite is the coordinator's |
| T-M6-A02 | AC32 | Caps (US15) | X7: start a new run | Run `M6-caps` | Refused `CAP_REACHED`; running run continues | — | NOT RUN (written, skipped without credentials: 9 cases) | — | Log: `CAP_REACHED`. The draft cap, research cap, import cap and company cap are each covered |
| T-M6-A03 | AC34 | Cancellation (US15) | Admin cancels the account (confirmed twice) | Run `M6-cancel` | Organization read-only for 30 days with export; then data deleted except a deletion record | — | NOT RUN (written, skipped without credentials) | — | Log: `ORG_CANCELLED`, `ORG_CANCEL_UNDONE`, `ORG_DELETED`. The deletion case needs the tick secret |
| T-M6-A04 | AC35 | Send after approval (US13) | F1 **off** (default); S01 `APPROVED` | Run the AC35 acceptance suite | No Send button; `POST /drafts/{id}/send` returns 404; export works | Export under a cancelled organization is covered by `M6-cancel`. The AC35 suite was not run here | NOT RUN | — | Log: — |
| T-M6-01 | FR-LOG-1 | Audit is append-only | — | Attempt UPDATE/DELETE on audit as each role | Denied | Static half: rule S30 passes on the repository and its fixture tests pass (offline). Live half (`M6-audit`, `rls-m6-live` group B and catalog) not run | PARTIAL: static PASS (scan), live NOT RUN | Scan output 2026-12-17; `tests/security/safety-scan-m6.test.ts` (43 passed) | |
| T-M6-02 | FR-LOG-5 | No page text or secrets in logs | Full run | Scan logs | None found | Rule S31 (new M6 files) and S24/S12 pass on the repository. `M6-audit` (live) checks that the audit read removes personal keys and values | PARTIAL: static PASS, live NOT RUN | Scan output | |
| T-M6-03 | FR-CAP-3 | Caps per organization | Two orgs | Exhaust org A | Org B unaffected | — | NOT RUN (written in `M6-caps`) | — | |
| T-M6-04 | NFR-PRIV-4 | Data-subject objection | Contact email | Run DSR runbook | Address suppressed; data removed within 30 days | Runbook written (`project-docs/runbooks/data-subject-requests.md`). `M6-privacy` (live) not run | NOT RUN | — | |
| T-M6-05 | FORECAST | 5,000 active companies | Seeded org | List and filter | Responsive (record timings) | — | NOT RUN | — | Not part of WS-SEC |
| T-M6-06 | FR-CAP-5 | Read-only guard covers every write route | A new write route is added | Run the scan; run the walk in `M6-cancel` | Scan fails a write route that skips the shared entry points; the walk finds no write that works | Scan rules S29 a, b, c: PASS on the repository and on fixtures (offline). The live walk: NOT RUN | PARTIAL: static PASS, live NOT RUN | Scan output; `safety-scan-m6.test.ts` | Issue M6-I10, M6-I11 |
| T-M6-07 | NFR-PRIV-2 | Retention keeps lists, companies and the audit log | Aged rows | Run the retention route | Old rows removed; suppression list, client list, active companies, audit rows kept | Static half: rule S32 passes on the repository and fixtures. Live: NOT RUN | PARTIAL: static PASS, live NOT RUN | Scan output | |
| T-M6-08 | NFR-SEC-1 | Database half of M6 | Migrations `20261218020000` and `20261218030000` applied | Run `rls-m6-live` | Check constraint, no user write to the cancellation dates, audit log append-only, counters read-only, task delete grant for the server role only | — | NOT RUN (skipped without credentials: 7 cases plus 2 catalog cases) | — | Fails in `beforeAll` with the migration name if not applied |
| T-M6-09 | NFR-PRIV-6 | Processor register exists and every row has a status | — | Read `project-docs/runbooks/processor-register.md` | Five processors, data, place, terms, status | Document written; all five rows OPEN (none reviewed) | DOCUMENT DONE, REVIEW OPEN | `project-docs/runbooks/processor-register.md` | Blocks the pilot (issue M6-I08) |

## Offline results recorded on 2026-12-17 (WS-SEC, parts a to c)

| Check | Result |
|-------|--------|
| `node scripts/safety-scan/scan.mjs` | passed, 1,676 files, rules S1 to S14, S18 to S28 and the new S29 to S32 |
| `tests/security/safety-scan*.test.ts` (11 files) | 289 passed, 0 failed (includes the 43 new cases of `safety-scan-m6.test.ts`); the existing pass-line tests were kept unchanged (the new rules print their own second line) |
| The five live M6 files | 5 files skipped, 44 cases skipped, 0 failed (no credentials in this run) |
| `node node_modules/typescript/bin/tsc --noEmit` | no errors |
| `eslint --max-warnings 0` on the files WS-SEC wrote | no warnings |
