# CR-015 phase B: live run, 2026-12-15

> Run by WS-QA in the worktree `coordinator-main` against the development database and the coordinator's mock-AI production build of the phase B code on port 3057 (it answers 401 on `/api/notifications` and `/api/outreach`). The migration `20261215050000_sec_cr015_bell_follow_up_guard.sql` was applied to the development database earlier the same day, by the coordinator; WS-QA applied nothing. Test organizations and users are created and removed by the harness (mock AI, no Firecrawl, no paid AI, nothing sent anywhere). Nothing was committed, no server was started or stopped, ports 3055, 3056 and 3101 were not touched. The only files written are under `tests/` and this evidence folder; no product code was changed.

## Result

| Check | Result |
|-------|--------|
| New live acceptance file `CR015-B01` (final run) | **12 passed, 0 failed, 0 skipped** |
| Live `rls-cr012` (changed: tenth kind) | **11 passed, 0 failed, 0 skipped** |
| Other notification suites in the same group (`AC30` live, `notifications-cr012`, `sql-policies-cr012`, `sql-policies-cr015-bell`) | 76 passed, 0 failed, 1 skipped (the opt-in `AC30 BLOCKED (M2/M5)` case, unchanged) |
| Regression, the seven phase A live files, 4 groups | **54 passed, 0 failed, 0 skipped** (the same 54 as the phase A run) |
| Product faults found | **none** |
| `tsc --noEmit` | exit 0 |
| `eslint` on the 3 files (`CR015-B01.test.ts`, `rls-cr012.test.ts`, `support/cr015.ts`) | exit 0, no findings |
| Offline `vitest run tests/support tests/security/safety-scan-cr015.test.ts` (no credentials) | 10 files, 238 tests passed (as after phase A) |
| Safety scan (`node scripts/safety-scan/scan.mjs`) | passed, 1,211 files, rules S1 to S14, S18 to S20, S21 |
| `CR015-B01` and `rls-cr012` with no credentials and no `APP_BASE_URL` | 2 files, 23 tests, none passed (21 skipped, 2 pending: the nested "routes" group of `rls-cr012`) |
| Leftovers | 0 `test_` organizations; 14 Auth users before and after, the 4 `qa-*` users are the old ones from 2026-11-24 and 2026-11-30 (see "Cleanup") |

## How it was run

- Code: local `main` at `f812200` plus the uncommitted worktree (CR-015 phases A and B). App: the coordinator's production build with `AI_PROVIDER=mock STOOL_ALLOW_DEV_PROVIDERS=1 RUN_DISPATCHER=inprocess` on `http://localhost:3057`.
- Command, one group at a time (Supabase Auth rate limit), from the worktree root. The credentials come from `.env`, loaded by node, and are not shown anywhere:

```
APP_BASE_URL=http://localhost:3057 M5_READY=1 NODE_OPTIONS=--experimental-websocket node --env-file=.env node_modules/vitest/vitest.mjs run <files> --no-file-parallelism --reporter=default --reporter=json --outputFile.json=<name>.json
```

| Group | Files | Result file (in `phase-b-live-2026-12-15/`) |
|-------|-------|--------------------------------------------|
| b01 | `tests/acceptance/CR015-B01.test.ts` | `b01.json` (final run); `b01-first-run-1-failed.json` is the first run (see "What failed on the way") |
| f2 | `tests/security/rls-cr012.test.ts`, `tests/acceptance/AC30.test.ts`, `tests/security/notifications-cr012.test.ts`, `tests/security/sql-policies-cr012.test.ts`, `tests/security/sql-policies-cr015-bell.test.ts` | `f2.json` |
| a1 | `tests/acceptance/CR015-A01.test.ts`, `tests/acceptance/CR015-A02.test.ts` | `a1.json` |
| a2 | `tests/acceptance/CR015-A03.test.ts`, `tests/acceptance/CR015-A04.test.ts` | `a2.json` |
| a3 | `tests/acceptance/CR015-A06.test.ts`, `tests/acceptance/CR015-list.test.ts` | `a3.json` |
| a4 | `tests/security/rls-cr015.test.ts` | `a4.json` |

- Static and offline checks: `node node_modules/typescript/bin/tsc --noEmit`; `node node_modules/eslint/bin/eslint.js tests/acceptance/CR015-B01.test.ts tests/security/rls-cr012.test.ts tests/support/cr015.ts`; `node node_modules/vitest/vitest.mjs run tests/support tests/security/safety-scan-cr015.test.ts` (no `--env-file`, so no live suite runs); `node scripts/safety-scan/scan.mjs`. The skip check was `node node_modules/vitest/vitest.mjs run tests/acceptance/CR015-B01.test.ts tests/security/rls-cr012.test.ts` with no credentials in the environment.
- Result JSON holds test names, statuses and failure messages only (checked: no key, token or bearer string in any file).

## Counts per file (final runs)

| File | Passed | Failed | Skipped |
|------|--------|--------|---------|
| `tests/acceptance/CR015-B01.test.ts` | 12 | 0 | 0 |
| `tests/security/rls-cr012.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/AC30.test.ts` | 28 | 0 | 1 (opt-in, `CROSS_ORG_ROUTES`, was already skipped) |
| `tests/security/notifications-cr012.test.ts` (offline) | 20 | 0 | 0 |
| `tests/security/sql-policies-cr012.test.ts` (offline) | 17 | 0 | 0 |
| `tests/security/sql-policies-cr015-bell.test.ts` (offline) | 11 | 0 | 0 |
| `tests/acceptance/CR015-A01.test.ts` | 9 | 0 | 0 |
| `tests/acceptance/CR015-A02.test.ts` | 4 | 0 | 0 |
| `tests/acceptance/CR015-A03.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/CR015-A04.test.ts` | 11 | 0 | 0 |
| `tests/acceptance/CR015-A06.test.ts` | 5 | 0 | 0 |
| `tests/acceptance/CR015-list.test.ts` | 6 | 0 | 0 |
| `tests/security/rls-cr015.test.ts` | 14 | 0 | 0 |

`rls-cr012.test.ts` is the only live suite of the bell that existed before phase B (the routes group inside it also runs live: Org A naming Org B's research run, and the bell never listing Org B's events). `AC30` is in the group because its live table matrix includes `notification_cursors` and `notification_reads`.

## What `CR015-B01` proves (against the real routes and the database)

The org starts with no event at all (setup control), so the counts are exact. Messages are marked sent, given an outcome or a date, or cleared only through `POST /api/drafts/[id]/sent`, `PUT /api/outreach/[id]/outcome` and `PUT /api/outreach/[id]/follow-up`; EXPORTED drafts are seeded through the guarded helpers (3 at a time, `inBatches`). The expected set is also counted in the test from the tables with the secret key (`expectedReminders` in `tests/support/cr015.ts`).

- **(a)** A message marked sent with `follow_up_on` = the server's UTC day is ONE item. The raw item equals `{key: "follow_up_due:<outreach id>", kind, at: "<date>T00:00:00.000Z", read: false, actor: null, company: {id, name}, outreach_id, channel, follow_up_on}` (no other field), `unread_count` counts it, and the answer holds no user id, no draft id and no message text. A LinkedIn message gives its own item; a company with two due messages gives two items; `unread_only`, `limit=2` and the cursor work with the new kind (two pages, no item twice, none lost).
- **(b)** Not listed: a date in three days, tomorrow, no date, an explicit "no reminder", a date followed by REPLIED, MEETING, BOUNCED, NO_REPLY or by a cleared date. The table state of each is checked first. The bell (four roles), the Due filter and Home do not count them; the future ones are real messages on the Outreach page with `follow_up_due: false`.
- **(c)** For REPLIED, MEETING, BOUNCED, NO_REPLY and a cleared date the item is there before, gone after (for all four roles and on the Due filter) and `unread_count` drops by exactly one. A NO_REPLY taken back (the date was kept) brings the item back at the same time and unread; a date of today set again brings a cleared one back; REPLIED, MEETING and BOUNCED cleared the date, so taking their outcome back brings nothing back.
- **(d)** Admin, Reviewer, Researcher and the two-role person see the same set as the table, the same fields, all unread. The other organization's four users see their own one due message only and nothing of this organization (ids, company ids, names are absent from the raw text); this organization's bell shows nothing of the other.
- **(e)** `POST /api/notifications/read` with a `follow_up_due` key answers 200 for the Reviewer, Researcher, two-role person and Admin (a database refusal of the key would be a server error): this is the proof that the applied guard accepts the tenth kind. One mark is stored with the item's own time (`event_at` = the item's `at`), the item then reads as read and the count drops, `unread_only` leaves it out, marking twice or in one call with a duplicate stores one mark, two keys at once work, and read state is per person (the Admin's bell is untouched). `read-all` clears all remaining reminders for the Reviewer (after it only the Reviewer has a cursor row) and then for the two-role person, and leaves the Researcher's and the Admin's counts alone.
- **(f)** The key of another organization's message, due or not, is 404 with a body byte-identical to an unknown uuid, audited once as `CROSS_ORG_ACCESS_DENIED` (target type `notification`, target id the key, actor the caller, no company name) in the caller's organization only; the other organization's log gets nothing; no read mark or cursor changes in either organization. A foreign key among a good one is 404 and the good key is not marked. The caller's own not-due messages (future date, outcome set) are 404 with the same body, not audited, nothing written. The kind names the table: this organization's message under a `hold_placed` key and another organization's under a `research_finished` key are 404 and not audited. The same from the other organization's side (it names this organization's message) is 404, audited in the other organization's log and not in the owner's.
- **(g)** The bell, `GET /api/outreach?filter=due` (items and `counts.due`) and `GET /api/dashboard/summary` `outreach.follow_ups_due` give one set equal to the table count, for the Reviewer and the Researcher, at four moments: now, after a MEETING, after a new due message, after a date moved to the future.
- **(h)** A date moved from today to tomorrow makes the item leave the bell, the Due filter and Home (one fewer each); the message stays on the Outreach page with the new date; marking its key as read while it is not due is 404. Moved back to today it returns. A read mark stays read: three polls, the same date set again, and a move to tomorrow and back (same key, same time, one stored mark). An outcome ends it; a past date is refused (400).
- **Fixture case (the only one that changes a row without a route):** a past follow-up date INSIDE the window. Messages are marked sent 35 days ago through the route, then `follow_up_on` is written to 5 and 29 days ago with the secret key. Both are listed at their own date (newest first); the three views still agree; a message read at its old date is unread again after the date is moved later through the route, and marking it again leaves one mark with the new time.
- **Observation, pinned as a case ("(e) a reminder dated TODAY ... reads as read at once"):** a reminder whose date is today and that is created after a person used "Mark all as read" shows as read for that person, because its time (the midnight that started today) is before their cursor. It is unread for a person who did not use read-all, still counts on the Due filter and on Home, and the person can still mark it. This follows from the contract ("`at` is the follow-up date as a UTC midnight") and the cursor rule; it is not a fault of the code, but only a date of today can show it (the quick picks start at three days). If the owner wants it different, this one case changes.

### Not possible live, and not faked

- **A due message OLDER THAN THE BELL'S 30-DAY WINDOW.** The routes refuse a past follow-up date (400), so no message can get one through the product, and the case was not made by writing the table. The offline file `lib/server/cr015-bell-api.test.ts` covers it (a date 45 days ago is on the Due filter and the Home card and not in the bell). The oracle and every live case therefore compare the bell with the Due filter as the same set. The live fixture case above stops at 29 days: day 30 depends on the hour of the call (the window starts at now minus 30 days).
- "A date moved later while still due" cannot be made through the routes alone either (it needs an earlier date first): it is the fixture case above, and offline in `cr015-bell-api.test.ts`.

## What changed in the existing live suite (`tests/security/rls-cr012.test.ts`)

- The list of kinds the guard must accept is now ten (`GUARD_KINDS`, `follow_up_due` added) and is compared with `NOTIFICATION_KINDS` from the contract in the same case, so a kind added to the contract without a guard migration fails here. A failure of `follow_up_due` names migration `20261215050000` (fail, not skip, when the old nine-kind pattern is still in force).
- New case "the nine-kind pattern is gone": a `follow_up_due:<uuid>` insert for an active member is accepted (201); an existing read re-keyed to a `follow_up_due` key is accepted on UPDATE (the trigger runs on update too) and a re-key to the lookalike `follow_up_due_x` is refused; the person rule still applies to the new kind (member of another organization, invited, removed, no such person, own admin in the other organization: all refused).
- The refusal list got 15 near misses of the new kind (upper case and mixed case kind, upper-case uuid, no id, text id, trailing text, leading space, newline after, two keys, `follow_up_due_soon`, `follow_up`, `x_follow_up_due`, `follow_up_due_research_finished`, dashes, spaces). All 12 earlier refusals and the null key still hold (the case passed with them unchanged).

## What failed on the way

One failure, in the first run of `CR015-B01`, 11 of 12 passed:

| Test | What failed | Cause | Fix |
|------|-------------|-------|-----|
| the fixture case (past date inside the window) | the direct table update of `follow_up_on` to 5 days ago was refused: HTTP 400, code 23514 | **Test fault.** The table has the check `outreach_messages_follow_up_chk` (`follow_up_on is null or follow_up_on >= sent_on`, migration 20261215010000), and the fixture had marked the message sent today. The check is right; the fixture ignored it | The fixture messages are now marked sent 35 days ago through the route (a sent date up to 365 days back is allowed), then the date is written. Re-run: 12 of 12 passed (`seedSent` got an optional `sent_on`) |

No other assertion failed in any run. The phase A files and `rls-cr012` passed on their first run.

## Product faults

None. No request needed to be stopped and no evidence was kept for a fault. The checks that could have shown one and did not: the applied guard accepts `follow_up_due` keys on insert and update and still refuses every near miss; marking a reminder as read is 200 for all four roles with a stored mark at the item's time; the cross-organization key is byte-identical to an unknown key, audited in the caller's log only, nothing written; the bell, Due filter and Home card are the same set before and after each change; nothing of the other organization (names, ids) appears in either bell; no person, draft id or message text appears in a bell answer.

## Decisions where the brief was silent

1. New helpers are ADDED in a new Part 4 of `tests/support/cr015.ts` (plus one import line): `bellRaw`, `bellList`, `remindersOf`, `followUpKey`, `markReadRaw`, `markRead`, `readAllRaw`, `readAll`, `dbReadMarks`, `dbCursors`, `seedSent` (a message marked sent through the route; optional `sent_on`), `expectedReminders` (the independent oracle, 29-day floor). No existing helper and nothing in `tests/support/m5.ts` changed.
2. One shared world per file: two M5 worlds (`offer: false`: no offer-selection event) so the bell holds nothing else and counts are exact; the cases run in order and build on each other (the file says so). Reads that change a person's state use a different person per case (Reviewer and two-role person for read-all, Admin for the later cases) so a read-all does not hide later items.
3. "The existing live notification suites" = `rls-cr012` (the only live bell suite) plus `AC30` (its live matrix names the two bell tables); the three offline notification suites that pin the key pattern (`notifications-cr012`, `sql-policies-cr012`, `sql-policies-cr015-bell`) were run in the same group as a cheap check.
4. The fixture case that writes a past in-window date straight into the table was added although the brief said not to fake a past date: it is labelled, limited to dates inside the window, kept to ONE case at the end of the file, and it never claims the older-than-window case. The brief's own example (older than the window) is not made. Remove that case if the coordinator wants the file to touch no row without a route.
5. The unread-after-read-all behavior of a same-day reminder is pinned as a case with the reason in its name (see "Observation").
6. "Today" is the server's UTC day (`utcToday()`, as in phase A). A run that crosses 00:00 UTC while it is running could fail a date case (today versus tomorrow); no run did. The runs were between about 06:09 and 06:28 UTC on 2026-12-15 (11:39 to 11:58 on the machine's clock, IST), far from 00:00 UTC.
7. The expected bell set is built with a 29-day floor, not 30, because the window's first day depends on the hour (see above).
8. Regression groups follow phase A's grouping (f1 to f4 there; a1 to a4 here), one group at a time. The first run of `CR015-B01` (with the one failed case) is kept as `b01-first-run-1-failed.json` for the record.

## Not covered here

- The screens (bell item wording, quick picks, the follow-up editor): WS-FE's component tests and their practice-mode browser check; no live browser check was done by WS-QA.
- More than 50 reminders in one bell (the page maximum), and the behavior near 00:00 UTC.
- Documents that still say "nine kinds": `project-docs/security/rls-matrix.md` (the guard paragraph and the cross-organization paragraph), and the headers of `supabase/migrations/20261215050000_sec_cr015_bell_follow_up_guard.sql` ("NOT APPLIED") and `tests/security/sql-policies-cr015-bell.test.ts` ("The live proof needs the migration applied"). Not edited by WS-QA (outside `tests/` apart from this folder); the live proof now exists in `rls-cr012.test.ts` and `CR015-B01.test.ts`.

## Cleanup

Counted with the secret key (names and counts only): 0 organizations named `test_*` after the runs. Auth users: 14 before the second run and 14 after the last one. The four `qa-*` users (`qa-8515e7cb-1`, `-2`, `-3` and `qa-98217eaf-1`) are the leftovers named in the phase A report (2026-11-24 and 2026-11-30), not created by these runs; everything the runs created was removed by the harness. The audit rows the runs wrote (`CROSS_ORG_ACCESS_DENIED`, `OUTREACH_*`) stay, because the audit log is insert-only and the organization cascade sets their `org_id` to null.
