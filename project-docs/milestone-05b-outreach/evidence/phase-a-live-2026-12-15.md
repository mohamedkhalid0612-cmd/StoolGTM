# CR-015 phase A: live run, 2026-12-15

> Run by WS-QA in the worktree `coordinator-main` against the development database and the coordinator's mock-AI production build on port 3057. The migrations `20261215010000_be_cr015_outreach_messages.sql` and `20261215030000_sec_cr015_outreach_guard.sql` were applied to the development database earlier the same day. Test organizations and users are created and removed by the harness (mock AI, no Firecrawl, no paid AI, nothing sent anywhere). Nothing was committed and no product code was changed: the only files written are under `tests/` and this evidence folder.

## Result

| Check | Result |
|-------|--------|
| Live suites, 7 files, final clean run | **54 passed, 0 failed, 0 skipped** |
| Product faults found | **none** |
| `tsc --noEmit` | exit 0 |
| `eslint` on the 8 new files | exit 0, no findings |
| Offline `vitest run tests/support tests/security/safety-scan-cr015.test.ts` | 10 files, 238 tests passed |
| Safety scan (`node scripts/safety-scan/scan.mjs`) | passed, 1,193 files, rules S1 to S14, S18 to S20, S21 |
| The 7 new files with no credentials and no `APP_BASE_URL` | 7 files, 54 tests skipped (never passed) |

## How it was run

- Code: local `main` at `f812200` plus the uncommitted worktree (CR-015 phase A of WS-BE, WS-FE, WS-SEC and the coordinator's two test-support edits). The app was started by the coordinator as a production build with `AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess` on `http://localhost:3057` (it answers 401 on `/api/drafts/queue`). It was not started or stopped by WS-QA. Ports 3055, 3056 and 3101 were not touched.
- Command, one group at a time (Supabase Auth rate limit), run from the worktree root. The credentials come from `.env`, loaded by node, and are not shown anywhere:

```
APP_BASE_URL=http://localhost:3057 M5_READY=1 NODE_OPTIONS=--experimental-websocket node --env-file=.env node_modules/vitest/vitest.mjs run <files> --no-file-parallelism --reporter=default --reporter=json --outputFile.json=<f1..f4>.json
```

| Group | Files |
|-------|-------|
| f1 | `tests/acceptance/CR015-A01.test.ts`, `tests/acceptance/CR015-A02.test.ts` |
| f2 | `tests/acceptance/CR015-A03.test.ts`, `tests/acceptance/CR015-A04.test.ts` |
| f3 | `tests/acceptance/CR015-A06.test.ts`, `tests/acceptance/CR015-list.test.ts` |
| f4 | `tests/security/rls-cr015.test.ts` |

- Result files of the final run, one per group with every test name and status: `phase-a-live-2026-12-15/f1.json` to `f4.json`.
- Offline and static checks: `node node_modules/typescript/bin/tsc --noEmit`; `node node_modules/vitest/vitest.mjs run tests/support tests/security/safety-scan-cr015.test.ts` (no credentials, so the live files skip); `node node_modules/eslint/bin/eslint.js <the 8 new files>`; `node scripts/safety-scan/scan.mjs`.

## Counts per file (final clean run)

| File | Case | Passed | Failed | Skipped |
|------|------|--------|--------|---------|
| `tests/acceptance/CR015-A01.test.ts` | C15-A01 | 9 | 0 | 0 |
| `tests/acceptance/CR015-A02.test.ts` | C15-A02 | 4 | 0 | 0 |
| `tests/acceptance/CR015-A03.test.ts` | C15-A03 | 5 | 0 | 0 |
| `tests/acceptance/CR015-A04.test.ts` | C15-A04 | 11 | 0 | 0 |
| `tests/acceptance/CR015-A06.test.ts` | C15-A06 | 5 | 0 | 0 |
| `tests/acceptance/CR015-list.test.ts` | list filters, company route, every-role read | 6 | 0 | 0 |
| `tests/security/rls-cr015.test.ts` | C15-S01 (Data API, guard trigger, routes) | 14 | 0 | 0 |
| **Total** | | **54** | **0** | **0** |

C15-A05 (Open on LinkedIn is a plain link, no server request) is a screen case and is not in these files; the safety scan (S21 and the LinkedIn-host rule) and WS-FE's `components/outreach/outreach.test.tsx` cover it. C15-S02 is `tests/security/safety-scan-cr015.test.ts` (offline, passed above).

## What each file proves (against the live routes and database)

- **A01**: an EXPORTED draft is marked as sent by a Reviewer, an Admin and a two-role person (201, one row, `sent_by` is the marker, `sent_on` is the server's UTC day, no user id and no message text in the answer, `Cache-Control: no-store`). The whole path through the real routes (DRAFT_READY 409, approve, APPROVED 409, copy exports, mark 201) and the approval view follow each step. DRAFT_READY, APPROVED and REJECTED are 409 with the fixed reason and store and audit nothing. Marking twice is 409 for every person and leaves the first row. Two simultaneous POSTs gave exactly one 201 and one 409 and one row and one audit row, in three rounds (same person, two Reviewers, Reviewer and Admin). The audit row `OUTREACH_MARKED_SENT` equals `{draft_id, company_id, channel, sent_on, follow_up_on}` and the whole outreach audit log holds no subject, sentence, quote, company name or domain. Dates: a future or a 367 days old `sent_on`, a past or 367 days ahead `follow_up_on`, an unknown channel and fields about a person are 400 and store nothing.
- **A02**: a Researcher gets 403 on mark, outcome and follow-up, each refusal is exactly one `ROLE_DENIED` row, and no row or audit row changes (the role is checked before the body). No session is 401 on all five routes. Admin, Reviewer, Researcher and the two-role person all read the list, the company's messages and the Home numbers; `can_update` is true only for Reviewer, Admin and the two-role person; `sent_by_you` only for the marker; no answer carries a user id or a `sent_by`/`outcome_by` field.
- **A03**: a SUPPRESSED, BLOCKED_EXISTING_CLIENT or ON_HOLD company (hold placed through the product's own route) gives 409 with the plain reason ("on hold", "suppression list", "existing client", "cannot be marked as sent"); nothing is stored or audited; the draft stays EXPORTED; the approval view says why; once the company is back in good standing the same draft is marked (201). An outcome is set while a hold is open (REPLIED then NO_REPLY by another person), the hold stays open and the company stays ON_HOLD (a reply suppresses nothing). A suppression, client record or hold placed after the message was sent shows as `company_note` in the list and the company page, read from the company record.
- **A04**: an outcome is set, changed and cleared; the stored `outcome`, `outcome_at` and `outcome_by` follow each step and are cleared together; the audit rows give `previous_outcome` and `outcome` in order; the same outcome again changes nothing and writes no audit row; every outcome of the list is accepted and anything else is 400. REPLIED, MEETING and BOUNCED clear the follow-up date (view, row and `follow_up_cleared: true` in the audit); NO_REPLY keeps it and a cleared date does not come back. A follow-up is set, changed and cleared with `previous_follow_up_on` audited; setting one while REPLIED, MEETING or BOUNCED stands is 409 with the fixed reason and changes nothing, and works after the outcome is cleared; NO_REPLY allows it; today and 365 days ahead are accepted, yesterday and 366 days ahead are 400.
- **A06**: Home `outreach` equals counts made in the test from `companies` and `outreach_messages` with the secret key (12 companies in the main case: leads 9, contacted 7, replied 3, meetings 2, follow-ups due 1, reply rate 42.9 %). A company with two messages counts once, a company on hold is a lead, suppressed and client companies are not, a contacted company suppressed later is still contacted. The numbers follow the tables after an outcome is cleared, a bounce, a later suppression and a released hold; a change made straight in the table with no audit row moves them (so they are not read from the audit log); every role reads the same numbers; the other organization starts at zero and its own message does not move this one.
- **list**: `GET /api/outreach` newest sent date first, newest record first within a day, equal to the table sorted the same way; `no_outcome` and `due` give the expected messages and the counts are for the whole organization whatever the filter; an outcome takes a message off Due and clearing it brings it back; an unknown filter (`replied`, `ALL`, `due,all`, an injection string) is 400; every role reads the same list; `GET /api/companies/[id]/outreach` is newest first, holds that company's messages only, is empty for a company never contacted, and 404 for an unknown id.
- **rls-cr015** (C15-S01):
  - Data API: no member of any role of either organization, and no anonymous request, reads, inserts, updates or deletes a row of `outreach_messages` (permission denied or no rows, and the table is identical afterwards). A probe with the publishable key and no user gave HTTP 401, code 42501 (no grant) on GET, POST, PATCH and DELETE.
  - Guard trigger through the service-role client, each refusal naming its rule and leaving the table unchanged: insert for a DRAFT_READY or APPROVED draft; a company of another organization; a draft of another organization; a draft of a different company; a draft that does not exist; an outcome outside the list (`SENT`, `replied`, `MAYBE`); an outcome without `outcome_at` or without `outcome_by`; `outcome_at` or `outcome_by` with no outcome; REPLIED, MEETING or BOUNCED with a follow-up date; a channel outside email and linkedin; a second row for one draft. Update that changes `sent_on`, `channel`, `org_id`, `draft_id`, `company_id` (also to another organization's company), `created_at` or `sent_by`; an update to a bad outcome, an outcome with no time or person, a follow-up date kept with an ending outcome, an outcome cleared without its time and person, a follow-up date set while the outcome is MEETING. Controls: the legal rows and updates are accepted (email, linkedin, a follow-up date, NO_REPLY with a date, REPLIED with the date cleared, clearing the outcome together with its time and person).
  - Routes: another organization's draft (`POST /sent`), message (`PUT /outcome`, `PUT /follow-up`) and company (`GET /api/companies/[id]/outreach`) are 404 for Admin, Reviewer and (for the read route) Researcher of the other organization, byte-identical to an unknown id; a Researcher is 403 on the write routes (role first). Each real-id attempt writes exactly one `CROSS_ORG_ACCESS_DENIED` row in the caller's organization (target `draft`, `outreach_message`, `outreach_message`, `company` with the right id and actor), an unknown id writes none, and nothing is written to the owner's log. Organization A's rows, audit rows and draft are unchanged. The other organization's list, counts and Home numbers show none of A's data. A body that names another organization, company, draft, person, contact name, email or LinkedIn address is a plain 400 and stores nothing.

## What failed on the way

One failure in the whole work, in the first live run of group f3, before any assertion ran:

| Test | What failed | Cause | Fix |
|------|-------------|-------|-----|
| `CR015-A06` (setup of the whole file) | `beforeAll` stopped with `fetch failed`, `ConnectTimeoutError` (10 s) while seeding | **Test fault.** Seven companies, each with findings, a draft and two status steps, were seeded at the same moment with `Promise.all`; the connection to the cloud database timed out. The five A06 cases were reported skipped and the harness removed its organizations (checked: no `test_` organization was left) | Setup is bounded to three at a time (`inBatches` in `tests/support/cr015.ts`, used by A06 and the list file). The re-run and the final run passed |

No assertion of any file failed in any run. The other files (A01, A02, A03, A04, list, rls-cr015) passed on their first run and again in the final run.

## Product faults

None. No request needed to be stopped and no evidence was kept for a fault. The checks that could have shown one and did not: the race (one 201, one 409, one row), the audit text rule (ids, channel and dates only, also no company name), the guard messages (each refusal names the rule that fired, not an incidental constraint), the cross-organization 404 (identical to an unknown id) and the audit of the attempt in the caller's log, and the Home numbers (equal to an independent count, also after a change that leaves no audit row).

## Decisions where the plan was silent

1. The new helpers are in a new file, `tests/support/cr015.ts`, so that `tests/support/m5.ts` (which the coordinator edited earlier for the outreach paths) is untouched. It imports the M5 helpers and changes none.
2. EXPORTED drafts are seeded through the guarded harness the way the M5 suites seed them (insert ready, then the legal steps APPROVED and EXPORTED, approver = the world's Reviewer), which is quick. The route path (approve, copy, mark) runs once in A01 so the real chain is proven too.
3. "Today" is the server's UTC day (`outreachToday`), so the tests use `new Date().toISOString().slice(0, 10)` and fixed offsets (`addDaysIso`). A run that crosses 00:00 UTC could fail a date edge case (today, 365 days ahead); no run did.
4. A suppression or an existing-client record placed on a company is a status change with the secret key in the test organization (a fixture step); a hold is placed and released through the product's own routes (`POST` and `DELETE /api/companies/[id]/hold`), as `seedHold` does. Real routes for lists were not used.
5. Only the three statuses of the plan are tested live (SUPPRESSED, BLOCKED_EXISTING_CLIENT, ON_HOLD). DUPLICATE is refused and not a lead by the same code, and is covered offline in `lib/server/cr015-outreach-api.test.ts`; it was left out live because a duplicate needs the import pipeline to build honestly.
6. The audit text check is stricter than the plan: it also looks for the company name and domain, because the rule is "ids, the channel and dates only".
7. Each guard refusal is asserted with a regular expression on the rule's own message, so a refusal caused by another constraint (a foreign key, a check) would not pass.
8. For the Data API, "denied or no rows" is accepted for each role, and the table is compared before and after every write attempt. The anonymous probe shows the denial is the missing grant (42501).
9. The role check runs before the body is read; one A02 case relies on that (a Researcher with an invalid body is still 403).
10. In the cross-organization case a Researcher of the other organization is checked for 403 on the write routes and for 404 only on the read route, as in `tests/security/rls-m5.test.ts`.
11. Result files of the final run are kept in `phase-a-live-2026-12-15/` (the way the M5 run keeps `f1.json` to `f7.json`).

## Not covered here

- C15-A05 as a screen case, the bell, Due card and screens (phase B and WS-FE), campaigns (phase C), the follow-up message (phase D).
- A `DUPLICATE` company live, the 500-row list limit live (offline only), and the behaviour near 00:00 UTC.
- The migrations were applied by the coordinator; WS-QA did not apply or change any. The retention and data-subject runbook rows for the new table (kickoff decision 14) are an M6 item.
- The leftover Auth users `qa-8515e7cb-*` and `qa-98217eaf-1` in the development project date from 2026-11-24 and 2026-11-30 and are not from this work (all users and organizations created by these runs were removed).
