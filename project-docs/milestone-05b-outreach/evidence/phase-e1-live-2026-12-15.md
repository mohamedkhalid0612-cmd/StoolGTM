# CR-016 phase E1 (the LinkedIn companion, server side): live tests, 2026-12-15 and 2026-12-16

> **Status: GREEN.** Written by WS-QA, run by the coordinator against the development database (three migrations applied on the owner's yes, 2026-12-15) and the production build with the mock AI on port 3057. Final runs: `rls-cr016` 40 of 40, `CR016-E01` 9 of 9, `CR016-E02` 22 passed and 1 skipped by design (the weekend case), `CR016-E03` 23 of 23 (twice), plus the CR-015 and no-send regression 335 passed, 0 failed, 1 skipped. Nothing here talks to linkedin.com or any other host; names and links are marker strings.

## Results (final runs)

| Group | Files | Passed | Failed | Skipped |
|-------|-------|-------:|-------:|--------:|
| CR-016 security | `tests/security/rls-cr016.test.ts` | 40 | 0 | 0 |
| CR-016 end to end | `tests/acceptance/CR016-E01.test.ts` | 9 | 0 | 0 |
| CR-016 limits and safety | `tests/acceptance/CR016-E02.test.ts` | 22 | 0 | 1 (weekend case: runs only Friday to Monday; today was a Tuesday; covered offline) |
| CR-016 dashboard rules | `tests/acceptance/CR016-E03.test.ts` | 23 | 0 | 0 |
| Regression CR-015 A to D | `CR015-A01` to `A06`, `CR015-list`, `rls-cr015`, `CR015-B01`, `CR015-C01` to `C03` (`rls-cr015-campaigns`), `CR015-D01`, `CR015-D02`, `rls-cr015-followup` | 197 | 0 | 0 |
| Regression no-send and SQL text | `rls-cr012`, `AC30`, `sql-policies-cr015*` (3 files), `M5-AC29`, `M5-AC67` | 144 | 0 | 1 (opt-in `AC30` case) |

Regression total with `CR016-E03`: **335 passed, 0 failed, 1 skipped**. The M1 to M4c, M5 draft and CR-014 live suites were NOT re-run (no code or table of those areas changed: the CR-016 work adds tables, one outreach column, one guard block and new routes); the owner may ask for the full regression.

Leftovers: after the final runs 0 `test_` organizations, 0 rows in the five CR-016 tables, 0 pairing failures, 2 real organizations, 14 users and 11 drafts, the same as before the runs.

## Faults found by the live runs (and what was done)

| Where | What | Kind | Fix |
|-------|------|------|-----|
| `rls-cr016` SUSPECTED FAULT cases (2) | `linkedin_claim_task` counted only claims with `claimed_at <= p_now`, so a call that carried an earlier time than a recorded claim (two requests with different start times, or clocks a few ms apart) did not see it and a daily limit of 1 recorded two claims (WS-SEC review LOW-10) | **Product fault** | New migration `20261215190000_be_cr016_claim_clock_fix.sql` (the four filters removed, the function otherwise identical, grants restated), applied on the owner's yes and read back; the fake store models the same rule; both cases pass |
| `rls-cr016` | `linkedin_settings` has no `id` column (its key is `org_id`) | Test fault | the generic read uses `org_id` for that table |
| `rls-cr016` (2 cases) | Postgres prints a jsonb value as `{"ok": false}` with a space | Test fault | compared as the Postgres text and as parsed JSON |
| `CR016-E02` case 16 | took 368 s against a 300 s limit (dozens of requests to the remote database), and cases 17 to 22 then failed with `fetch failed` while creating their organization | Test fault (latency) | the limit is 600 s; cases 16 to 22 re-run and green; the whole file re-run green |
| `CR016-E02` case 22 | counts organizations across the whole file, so it failed in a subset run | Test design (needs the whole file) | whole file run |
| regression `d01`, `d02`, `rls-cr015-followup`, `M5-AC29`/`AC67` | skipped cases and `AI_NOT_CONFIGURED`: the test server was started without `AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess` | Run-command slip | server restarted with those variables, the four groups re-run and green |

Also confirmed live: deleting 18 organizations that held claimed and delivery-unknown tasks worked (the cascades of `linkedin_tasks` to company, contact, draft and device), which is the independent review's HIGH-1 fix proven on the real database.

## How it was run

The files and cases:

## Files

| File | Cases | What it proves |
|------|-------|----------------|
| `tests/acceptance/CR016-E01.test.ts` | 9 | The protocol end to end through the real routes with a fake companion over HTTP: pair, enable, add a contact, queue and claim a CONNECT, the server-made CHECK, queue and claim the MESSAGE, DELIVERED makes ONE view (task, draft, outreach row, lists, audit); the waiting message with wait 0 and 1 and the 21-day expiry |
| `tests/acceptance/CR016-E02.test.ts` | 23 | Claim order and limits, kill switch, window, weekend, every NEEDS_PERSON code, repeated failures, lease expiry, hash and result refusals, rehearsal rules, MESSAGE FAILED to DELIVERY_UNKNOWN, stuck REQUEST_QUEUED housekeeping, token matrix, pairing, final privacy sweep |
| `tests/acceptance/CR016-E03.test.ts` | 23 | Roles on 15 routes, cross-organization ids, contact and queue rules, cancel, usage figures, settings and switches, devices, personal-data sweep |
| `tests/security/rls-cr016.test.ts` | 35 | Data API denial on the six tables, the guard triggers, the unique indexes, the outreach guard, the two RPCs (pairing incl. the 300-wrong-code lock, claim incl. two races), foreign-key cascades, optional catalog group |
| `tests/support/cr016-live.ts` | none (helpers) | `FakeCompanion`, `pairDevice`, seeding, forced claims, DB readers, `leakCounts`, `deletePairingFailures` |

### E01 cases

Group A (one organization, in order, about 4 to 5 minutes because the real minimum gap is waited twice): A1 off by default, pairing code, pairing, DISABLED then enabled; A2 contact added by a Reviewer (normalised link), Researcher refused; A3 CONNECT queued, claimed (link yes, name never), REQUESTED, REQUEST_PENDING, audit, repeat writes nothing; A4 no claim inside the gap, not due at 1 h, due at 21 h and the server makes the CHECK, ACCEPTED gives CONNECTED; A5 MESSAGE queued with follow-up 5 days, claimed with text and hash equal to the ones computed in the test, DELIVERED gives one outreach row (linkedin, companion, sent by the Reviewer, local sent date, follow-up date, campaign), draft EXPORTED, lists, audit, repeat records nothing, draft cannot be queued again; A6 nothing personal in any audit row, usage, settings, device list or task list.
Group B (an organization each, no waiting): B1 wait 0 days, B2 wait 1 day (acceptance time moved back through the test's own row), B3 21-day expiry gives NOT_ACCEPTED and cancels the waiting message.

## Commands

From the worktree root, ONE file at a time (Supabase Auth rate limit). The credentials come from `.env`, loaded by node, and are never shown:

```
APP_BASE_URL=http://localhost:3057 M5_READY=1 NODE_OPTIONS=--experimental-websocket node --env-file=.env node_modules/vitest/vitest.mjs run <file> --no-file-parallelism --reporter=default --reporter=json --outputFile.json=<name>.json
```

Order: `rls-cr016` (database only, no app needed), then `CR016-E03`, `CR016-E02`, `CR016-E01`. Needs:

- the CR-016 migrations applied to the development database, including the four rule changes (contact change date, pairing global lock of 300, rehearsal and DELIVERY_UNKNOWN, foreign-key cascades and the stuck REQUEST_QUEUED housekeeping);
- an app build with the mock AI on port 3057 that has the phase E1 routes (the tests never start or stop it);
- `SUPABASE_ACCESS_TOKEN` in the environment for the optional database-catalog group of `rls-cr016` (it skips without it);
- the weekend case of `CR016-E02` runs only when some time zone is Saturday or Sunday now (Friday to Monday); otherwise it prints why it is skipped.

Offline check (no credentials, nothing live):

```
node node_modules/vitest/vitest.mjs run tests/support lib/server/cr016-companion-api.test.ts lib/server/cr016-linkedin-api.test.ts tests/security tests/acceptance/CR016-E01.test.ts tests/acceptance/CR016-E02.test.ts tests/acceptance/CR016-E03.test.ts tests/security/rls-cr016.test.ts
```

Before and after each live file the six places (`test_` organizations, `linkedin_tasks`, `outreach_contacts`, `companion_devices`, `companion_pairings`, `companion_pairing_failures`) are counted and must be equal; the files that write wrong pairing codes empty `companion_pairing_failures` afterwards.

## Points to check when the run happens (from reading, not yet seen)

1. Two cases in `rls-cr016` are named SUSPECTED FAULT: `linkedin_claim_task` counts only claims with `claimed_at <= p_now` and the service passes the request START time, so a request that started earlier and took the lock later may not see a newer claim and could exceed a limit. They fail if the fault is real.
2. The database refuses to move `last_request_at` back (unless the link changes) and `claimed_at` back, so the tests build old contacts through legal moves and fabricate old claims in one move; the minimum gap after a REAL claim cannot be time-travelled and is waited in E01.
3. A MESSAGE DONE with a missing hash is audited as reason HASH_MISMATCH (no separate code).

## Not testable live

The RPC branch "MESSAGE with attempts of 1 or more while QUEUED" (the guard makes it unreachable); MIN_GAP is reported only when a task is queued; the weekly cap is reported as DAILY_LIMIT; a companion outreach row for another organization's task (the task guard blocks it); TEXT_EMPTY queue refusal and follow-up-not-needed refusal (covered offline); log-line leakage (no log access); the 300-wrong-code lock-out through the route (only through the RPC in `rls-cr016`); the AI-generated draft (drafts are seeded APPROVED, the AI is not part of this phase).

## Phases E2 to E4: live results on the rebuilt servers (2026-12-16)

The development database already held the bell guard migration (`20261216010000_sec_cr016_bell_guard.sql`, applied on the owner's yes). Both servers (3055 real mode, 3057 mock AI) were rebuilt and restarted with the E2 to E4 code. One file at a time, same command as above:

| File | Result | What it covers |
|---|---|---|
| `tests/security/rls-cr012.test.ts` | 12 passed | bell tables still deny-by-default with the replaced guard |
| `tests/security/rls-cr016.test.ts` | 40 passed | CR-016 tables, guards, functions (unchanged since E1) |
| `tests/acceptance/CR016-E01.test.ts` | 9 passed | pairing, roles, queueing |
| `tests/acceptance/CR016-E02.test.ts` | 22 passed, 1 skipped | claim, limits, results (the weekend case skips unless a time zone is on a weekend) |
| `tests/acceptance/CR016-E03.test.ts` | 23 passed | companion results and the connection flow |
| `tests/acceptance/CR015-B01.test.ts` | 12 passed | follow-up bell unchanged |
| `tests/security/rls-cr016-e2.test.ts` | 19 passed | the replaced bell guard accepts the twelve kinds and refuses near-miss keys; CR-016 tables unreadable by the Data API; catalog checks |
| `tests/acceptance/CR016-E04.test.ts` | 16 passed (15 on the first run) | bell items for a person who must act and an accepted request, Home numbers for every role and per organization, the settings time zone for "delivered today", unknown-contact expiry, offboarding of a member |

The one failure on the first run of `CR016-E04` was the test's own expectation: every message set-up creates its own company with a connected contact, so `connected_companies` rises by one each time; only `delivered_today` depends on the finish time. The test was corrected and the file re-run: 16 of 16. The server's numbers matched the independent oracle each time.

Leftovers after all runs (counted by the same read-only query): test organizations 0, CR-016 tables 0 (contacts, tasks, devices, pairings, pairing failures, settings, campaigns, outreach rows), today's QA users 0; the two real organizations, 14 users and 11 drafts are unchanged.

Not run live: nothing in E2 to E4 touches LinkedIn. The companion's 561 tests use a local mock page only; the first real rehearsal is the owner's.
