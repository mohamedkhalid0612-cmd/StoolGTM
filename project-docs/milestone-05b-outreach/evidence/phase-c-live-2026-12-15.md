# CR-015 phase C (campaigns): live run, 2026-12-15

> Run by WS-QA in the worktree `coordinator-main` against the development database and the coordinator's mock-AI production build of the phase C code on port 3057 (it answered 401 on `/api/campaigns` and `/api/outreach` before the run). The two campaign migrations (`20261215070000_be_cr015_campaigns.sql`, `20261215090000_sec_cr015_campaigns_guard.sql`) were applied to the development database by the coordinator, after the owner's yes, and read back; WS-QA applied nothing. Test organizations and users are created and removed by the harness (mock AI, no Firecrawl, no paid AI, nothing sent anywhere). Nothing was committed, no server was started or stopped, ports 3055, 3056 and 3101 were not touched, and no product code was changed. The only files written are under `tests/` and this evidence folder. The runs were between about 08:40 and 09:31 UTC on 2026-12-15.

## Result

| Check | Result |
|-------|--------|
| New live acceptance file `CR015-C01` (lifecycle and rules), final run | **26 passed, 0 failed, 0 skipped** (the first run was 25 passed, 1 failed: a test fault, see "What failed on the way") |
| New live acceptance file `CR015-C02` (numbers and the outreach link), first run | **18 passed, 0 failed, 0 skipped** |
| New live security file `rls-cr015-campaigns` (Data API and guards 14 + routes 6), final run | **20 passed, 0 failed, 0 skipped** (the same 20 passed in all four runs; the race cases were widened between runs, see "What failed on the way") |
| Regression, the seven phase A live files | **54 passed, 0 failed** (A01 9, A02 4, A03 5, A04 11, A06 5, `CR015-list` 6, `rls-cr015` 14: the same 54 as in phases A and B) |
| Regression, the phase B live files | `CR015-B01` **12 passed**; `rls-cr012` **11 passed**; `AC30` **28 passed, 1 skipped** (the opt-in `AC30 BLOCKED (M2/M5)` case, unchanged); `notifications-cr012` 20, `sql-policies-cr012` 17, `sql-policies-cr015-bell` 11 (offline, in the same group), all passed |
| Other live suites that touch the Mark as sent path or the no-send rule | `M5-AC29` **7 passed**, `M5-AC67` **12 passed** (live probes of send-like paths, including `/api/outreach`); `sql-policies-cr015` 23 and `sql-policies-cr015-campaigns` 41 (offline, the migration text) passed |
| Product faults found | **none** |
| `tsc --noEmit` | exit 0 |
| `eslint` on the 6 files written or changed | exit 0, no findings |
| Offline `vitest run tests/support tests/security/safety-scan-cr015.test.ts tests/acceptance/CR015-C01.test.ts tests/acceptance/CR015-C02.test.ts tests/security/rls-cr015-campaigns.test.ts` (no credentials, no `APP_BASE_URL`) | 14 files: 11 passed (250 tests), 3 skipped (64 tests = 26 + 18 + 20), 0 failed. The 11 passed files include the offline self-test of the funnel oracle (12 tests) |
| Safety scan (`node scripts/safety-scan/scan.mjs`) | passed, 1,266 files, rules S1 to S14, S18 to S20, S21 (1,249 files at the first phase C pass; the count moved because other workstreams added files) |
| Leftovers | 0 `test_` organizations; 14 Auth users, none created on or after 2026-12-15 (the 4 `qa-*` users are the old ones from 2026-11-24 and 2026-11-30); `campaigns` and `campaign_companies` hold 0 rows (see "Cleanup") |

## How it was run

- Code: local `main` at `f812200` plus the uncommitted worktree (CR-015 phases A, B and C). App: the coordinator's production build with `AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess` on `http://localhost:3057`.
- Command, ONE group at a time (Supabase Auth rate limit), from the worktree root. The credentials come from `.env`, loaded by node, and are not shown anywhere:

```
APP_BASE_URL=http://localhost:3057 M5_READY=1 NODE_OPTIONS=--experimental-websocket node --env-file=.env node_modules/vitest/vitest.mjs run <files> --no-file-parallelism --reporter=default --reporter=json --outputFile.json=<name>.json
```

| Group | Files | Result file (in `phase-c-live-2026-12-15/`) | Duration |
|-------|-------|---------------------------------------------|----------|
| c01 | `tests/acceptance/CR015-C01.test.ts` | `c01.json` (final); `c01-first-run.json` is the first run (1 failed) | 223 s |
| c02 | `tests/acceptance/CR015-C02.test.ts` | `c02.json` (a copy of `c02-first-run.json`, which passed at once) | 184 s |
| c03 | `tests/security/rls-cr015-campaigns.test.ts` | `c03.json` (final, fourth run); `c03-first-run.json` (the file as first written), `c03-second-run.json`, `c03-third-run.json` (intermediate race widening, all 20 passed) | 229 s |
| reg-a1 | `tests/acceptance/CR015-A01.test.ts`, `CR015-A02.test.ts` | `reg-a1.json` | 84 s |
| reg-a2 | `tests/acceptance/CR015-A03.test.ts`, `CR015-A04.test.ts` | `reg-a2.json` | 159 s |
| reg-a3 | `tests/acceptance/CR015-A06.test.ts`, `CR015-list.test.ts` | `reg-a3.json` | 54 s |
| reg-a4 | `tests/security/rls-cr015.test.ts` | `reg-a4.json` | 115 s |
| reg-b01 | `tests/acceptance/CR015-B01.test.ts` | `reg-b01.json` | 184 s |
| reg-f2 | `tests/security/rls-cr012.test.ts`, `tests/acceptance/AC30.test.ts`, `tests/security/notifications-cr012.test.ts`, `sql-policies-cr012.test.ts`, `sql-policies-cr015-bell.test.ts`, `sql-policies-cr015.test.ts`, `sql-policies-cr015-campaigns.test.ts` | `reg-f2.json` | 63 s |
| reg-m5send | `tests/acceptance/M5-AC29.test.ts`, `tests/acceptance/M5-AC67.test.ts` | `reg-m5send.json` | 50 s |

- Static and offline checks: `node node_modules/typescript/bin/tsc --noEmit`; `node node_modules/eslint/bin/eslint.js tests/acceptance/CR015-C01.test.ts tests/acceptance/CR015-C02.test.ts tests/security/rls-cr015-campaigns.test.ts tests/support/cr015.ts tests/support/cr015-campaign-selftest.test.ts tests/acceptance/CR015-list.test.ts`; `node node_modules/vitest/vitest.mjs run tests/support tests/security/safety-scan-cr015.test.ts tests/acceptance/CR015-C01.test.ts tests/acceptance/CR015-C02.test.ts tests/security/rls-cr015-campaigns.test.ts` (no `--env-file`, so nothing live runs); `node scripts/safety-scan/scan.mjs`.
- Result JSON holds test names, statuses and failure messages only (checked: no key, token, bearer or apikey string in any file).

## Counts per file (final runs)

| File | Passed | Failed | Skipped |
|------|--------|--------|---------|
| `tests/acceptance/CR015-C01.test.ts` | 26 | 0 | 0 |
| `tests/acceptance/CR015-C02.test.ts` | 18 | 0 | 0 |
| `tests/security/rls-cr015-campaigns.test.ts` | 20 | 0 | 0 |
| `tests/acceptance/CR015-A01.test.ts` | 9 | 0 | 0 |
| `tests/acceptance/CR015-A02.test.ts` | 4 | 0 | 0 |
| `tests/acceptance/CR015-A03.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/CR015-A04.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/CR015-A06.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/CR015-list.test.ts` (one assertion changed) | 6 | 0 | 0 |
| `tests/security/rls-cr015.test.ts` | 14 | 0 | 0 |
| `tests/acceptance/CR015-B01.test.ts` | 12 | 0 | 0 |
| `tests/security/rls-cr012.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/AC30.test.ts` | 28 | 0 | 1 (opt-in, was already skipped) |
| `tests/security/notifications-cr012.test.ts` (offline) | 20 | 0 | 0 |
| `tests/security/sql-policies-cr012.test.ts` (offline) | 17 | 0 | 0 |
| `tests/security/sql-policies-cr015-bell.test.ts` (offline) | 11 | 0 | 0 |
| `tests/security/sql-policies-cr015.test.ts` (offline) | 23 | 0 | 0 |
| `tests/security/sql-policies-cr015-campaigns.test.ts` (offline) | 41 | 0 | 0 |
| `tests/acceptance/M5-AC29.test.ts` | 7 | 0 | 0 |
| `tests/acceptance/M5-AC67.test.ts` | 12 | 0 | 0 |

## What each new file proves

`CR015-C01` (FR-CMP-1, kickoff decision 8): create (201, trimmed name, three channels, 80 characters, one audit row with the channel only; the 400 cases store nothing; duplicate name in any case is 409 with the fixed sentence and the field `name`; another organization may reuse it; two creations at the same moment give one 201 and one 409); add (counts, one audit row with count and ids, idempotent, `in_other_campaign` naming the other campaign, `not_a_lead` for SUPPRESSED, BLOCKED_EXISTING_CLIENT, DUPLICATE, ON_HOLD joins, a member suppressed later stays, 400 and 404 cases write nothing); remove (history row kept, 409 for a non-member, 404 cases, re-adding makes a NEW row, moving a company); patch (rename, channel, a no-op writes and audits nothing, taken name 409, renames racing); archive (final, keeps members and numbers, frees the companies in the database, an archived campaign refuses add, removal and channel change, can be renamed, never reopens, name stays taken, archiving twice or at the same moment audits once); list (filters, newest first, whole-organization counts, `can_create` and `can_manage` per role, each funnel equals the count from the tables); detail (member rows newest first, newest draft state, every role reads, 404s); roles (Researcher 403 on every write with exactly one ROLE_DENIED row each, role before body and before id; no session 401 on every route); answers (no-store everywhere, no user id); audit (ids, counts and what changed only; no campaign, company or domain name in any audit row); large (501 members, three adds of 200, 200 and 101, the detail gives 500 and `truncated`).

`CR015-C02` (FR-CMP-2, FR-CMP-3, kickoff decision 9): one story S0 to S14 (add, draft ready, approve, copy, mark as sent, outcomes, a follow-up due today, a second message, a removal AFTER sending, a company sent before it joined, a move to a second campaign, archive). After EVERY moment the funnel (detail for two roles, list) equals an independent count from the tables AND the literal numbers written in the file (the literals are replayed offline by `cr015-campaign-selftest.test.ts`). The campaign is copied into `outreach_messages.campaign_id` at Mark as sent (null for none, for one that left before, for one whose campaign was archived before; the other campaign's id for one that moved; a campaign in the request body is never taken) and never rewritten later. `OutreachMessageView.campaign`, the outcome answers, the draft's approval view and `CompanyOutreach.campaign` (ACTIVE only, present as null) all agree. `GET /api/outreach?campaign_id=` limits the list, keeps `counts` whole-organization, combines with `filter`, 400 for a non-uuid, 404 (not audited) for an unknown id, 404 with the same body and CROSS_ORG_ACCESS_DENIED in the caller's log only for another organization's id. Adding, removing, archiving and adding again start no research run, write no draft, mark nothing sent and change no company, draft, finding, score, run log or usage counter (fingerprint of nine tables equal before and after, no audit row other than CAMPAIGN_*).

`rls-cr015-campaigns` (C15-S01 phase C): no signed-in user or anon reads or writes `campaigns` or `campaign_companies` through the Data API; each guard refusal is checked with a regex on its own message (campaign: channel, status on insert, reopening, archive time, channel while archived, id, org_id, created_at, created_by; name constraints and the unique name; member: campaign or company of another organization or missing, archived campaign, already removed, `active` false on insert, undone or changed removal, removal from an archived campaign, `active` back to true, identity columns, unique active membership); the archive trigger frees the members in the same step; the outreach guard's `campaign_id` rules and ON DELETE SET NULL; two database-level races; and, in the routes group, 404 byte-identical to an unknown id on every campaign route with CROSS_ORG_ACCESS_DENIED in the caller's log only, a bulk add with one foreign company id writing nothing, no organization, creator or adder taken from a body, and two route-level races.

Race results seen live (final run of `rls-cr015-campaigns`): the database race (a member insert against an archive of the campaign, eight rounds, one side started up to 1.5 s later) gave "archived first" five times (the insert refused by the guard with `a company can only join an active campaign`, HTTP 400) and "member then archived" three times (the archive freed the new member); every round ended with an ARCHIVED campaign, no active member, and a member row exactly when the insert was accepted. The route race (an add against an archive, five rounds, the archive started 0 to 900 ms later) gave the plain 409 once and 200 four times; no 5xx; same end state in every round. The two-campaign races (one company into two campaigns at the same moment) gave exactly one membership and the loser's 409 named the winner's campaign, in every round.

## What failed on the way

Only one assertion failed in the whole run, in the first run of `CR015-C01` (25 of 26 passed):

| Test | What failed | Cause | Fix |
|------|-------------|-------|-----|
| `CR015-C01 (archive, rules)`: an archived campaign accepts no company (409), keeps its channel, can be renamed | the rename answer was compared with the table read-back: `archived_at` expected `2026-12-15T08:48:14.272+00:00` (database text), received `2026-12-15T08:48:14.272Z` (the API's ISO text) | **Test fault.** The same instant in two spellings; the product is right (the contract answers ISO with `Z`) | The assertion now compares the instant: `new Date(stored.archived_at).toISOString()`. Re-run: 26 of 26 passed. The failing case aborted midway, so its later assertions (audit details of the archive and the rename, name stays taken) first ran in the re-run and passed there |

No other assertion failed in any run. `CR015-C02` passed on its first run and the regression files passed on their first run.

Not a failure, but a change to the test: the first run of `rls-cr015-campaigns` passed 20 of 20, yet its console line showed that both race cases had only ever seen ONE order of the two operations (the insert always first; the add always answered 409). The cases were therefore widened and re-run three times (runs 2 to 4, all 20 passed each time):

- Run 2: the archive started 0 to 900 ms after the add in the route race: both orders appeared (409, 409, 200, 200, 200).
- Run 3: the database race delayed the insert by up to 150 ms: the insert still won every round. Cause (test side, found by reading the harness): a PATCH through `h.service` first makes one extra request (the check that the organization is a test organization), so the archive reaches the database one round trip after the insert.
- Run 4 (final, `c03.json`): the database race starts one side up to 1.5 s later (delays of -1500, -1000, -700, -450, -250, 0, 250 and 500 ms, a negative number delaying the insert): both orders appeared (five "archived first", three "member then archived"), and the route race gave 409 once and 200 four times. The assertions did not change; the guard's 400 branch (`a company can only join an active campaign`) is now also checked inside the race.

No product code was involved in any of these.

## Product faults

None. No request needed to be stopped and no evidence was kept for a fault. The checks that could have shown one and did not: every funnel number equals both the independent table count and the written literal at every moment of the story; the campaign copied at Mark as sent is never rewritten and never taken from the body; every guard refusal fires with its own message on the applied migrations; the archive frees the members in the same step; one company never holds two active memberships, also under concurrency; another organization's campaign or company id is 404 byte-identical to an unknown id, audited in the caller's log only, and a bulk add with one foreign id writes nothing; a Researcher is refused every write with exactly one ROLE_DENIED row; no user id, name, domain or message text appears in an answer or an audit row where it must not; adding, removing and archiving change nothing else (nine-table fingerprint); no send path exists (`M5-AC29`, `M5-AC67`, `safety-scan` S18 to S20).

## Decisions where the brief was silent

1. New helpers are ADDED in a new Part 5 of `tests/support/cr015.ts` (plus two import lines): route wrappers (`...Raw` and typed), `seedDraftOn`, `dbCampaigns`, `dbCampaignById`, `dbMembers`, `dbCurrentMembers`, `dbMembersOfCompany`, `campaignAuditRows`, `allAuditRows`, `worldFingerprint`, `funnelFromRows` and `expectedFunnel` (the independent oracle), `seedCompaniesBulk`. No existing helper and nothing in `tests/support/m5.ts` changed.
2. One shared world per file; the cases run in order and build on each other (each file says so). `rls-cr015-campaigns` makes its own world per group (Data API group, routes group).
3. The funnel oracle is also pinned offline: `tests/support/cr015-campaign-selftest.test.ts` replays the C02 story (12 cases) so the literals in the live file cannot drift from the oracle.
4. A campaign named in a Mark as sent body: the contract (`MarkSentInput`) is `.strict()`, so the expected answer is 400; the C02 case accepts 400 (refused) or 201 with a null campaign (ignored) and asserts that the body never chose the campaign. It passed.
5. Race behaviours asserted strictly, all of which passed: the loser of two simultaneous adds is told the taken company and by which campaign (`skipped[].campaign` names the winner); archiving twice or at the same moment audits exactly once; two simultaneous creations of one name give one 201 and one 409.
6. `CR015-list` (a predecessor) changed by ONE assertion: `toEqual({ company_id, messages: [] })` became `toMatchObject({ company_id, messages: [] })` plus `(none.campaign ?? null)` is null, because the phase C route answers `campaign: null` for a company in no ACTIVE campaign. It passes on the phase C build (6 of 6); it also holds for a phase A or B build.
7. "Existing live suites that touch Mark as sent": by search of `tests/` for the path, the function and the tables, the live files that name them are the phase A and B acceptance files (run), `rls-cr015` (run), and `M5-AC29` and `M5-AC67` (their live probes name `/api/outreach` and the send-like paths; run, 19 passed). `rls-cr012`, `AC30` and the three offline bell suites ran as in phase B. No other file in `tests/` calls the sent route or reads the outreach tables live: `drafts-m5` names the route only in a static route list, `rls-m5` does not name it, and `offers-m4d` only has the word "campaign" in a sample sentence.
8. "Today" is the server's UTC day (`utcToday()`). A run that crosses 00:00 UTC could fail a date case; no run did (the runs were between 08:40 and 09:31 UTC).
9. Regression groups follow phases A and B (a1 to a4 as in phase B; `reg-f2` and `reg-b01` as phase B's f2 and b01), one group at a time; `reg-m5send` is new in phase C.

## Observations about the service (for the owner or WS-BE; none is a failing test)

1. `companies_freed` in the `CAMPAIGN_UPDATED` audit row is counted before the compare-and-set update of the archive, so a company added to the campaign in between is freed but not counted. Rare and harmless, but the audit number can be one low.
2. In the add race path, `skipped[].campaign` can be null if the winner's membership row cannot be read back at that moment (`now.get(companyId) ?? null`). The race cases asserted the name and it was there in every round; the null path was not reached.
3. `removeCompany` checks "campaign archived" before "not a member", so removing a non-member from an archived campaign says "archived" (409) rather than "not a member" (also 409). Both are the same status.
4. Name uniqueness is case-insensitive in the database by `lower(name)` and in the service by `toLowerCase`; for exotic Unicode the two can disagree. The live cases use ASCII case changes, which agree.
5. `DRAFT_REVIEWER_ROLES = ["reviewer"]` relies on Admin counting as every role in the role check; the tests confirm Admin can do everything a Reviewer can.
6. `CompanyOutreach.campaign` is optional in the contract but the service always sends it (null when none); the contract could make it required.
7. The campaign sentences `CAMPAIGN_NOT_A_LEAD` and `CAMPAIGN_IN_OTHER` are used by `lib/ui/campaign.ts` (`skipSentence`), so they are not dead code.

## Not covered here

- The screens (campaign pages, the add dialog, the funnel display): WS-FE's component tests and their practice-mode browser check; no live browser check was done by WS-QA.
- More than 500 members in one campaign (the cap, `CAMPAIGN_COMPANIES_MAX`): the live case adds 501 and checks 500 plus `truncated`; a campaign with thousands of members was not made.
- Behaviour near 00:00 UTC (date-dependent follow-up counts).
- Order of two operations to the millisecond: the race cases cover both orders by delay, not by controlling database locks.

## Cleanup

Counted with the secret key (counts and the old `qa-*` names only): 0 organizations named `test_*` after the last run (2 organizations in total, neither a test one). Auth users: 14, the same as before the phase C runs; none was created on or after 2026-12-15. The four `qa-*` users (`qa-8515e7cb-1`, `-2`, `-3` and `qa-98217eaf-1`) are the leftovers named in the phase A and B reports (2026-11-24 and 2026-11-30), not created by these runs. `campaigns` and `campaign_companies` hold 0 rows, so everything the runs created was removed by the harness (the organization cascade). The audit rows the runs wrote (`CAMPAIGN_*`, `CROSS_ORG_ACCESS_DENIED`, `ROLE_DENIED`, `OUTREACH_*`) stay, because the audit log is insert-only and the organization cascade sets their `org_id` to null.
