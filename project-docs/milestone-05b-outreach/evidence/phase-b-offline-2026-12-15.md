# CR-015 phase B: offline checks (2026-12-15)

> Phase B = follow-up dates and the bell reminder (decision 7; kickoff section "Phase B design"). Run by the coordinator on the combined work of WS-BE and WS-FE in the worktree `coordinator-main`. Nothing committed, the new migration is NOT applied, no live test has run, `next build` was not run (the app on port 3055 and the test copy on 3057 still run the phase A build).

| Check | Result |
|-------|--------|
| `tsc --noEmit` | exit 0 |
| `eslint .` | 0 errors; 7 warnings, all in `lib/research/discovery/` (same as before CR-015) |
| Safety scan | passed: 1,202 files, rules S1 to S14, S18 to S20, S21 |
| Full offline suite | 234 files passed, 97 skipped (opt-in or live); **5,132 tests passed, 0 failed**, 954 skipped. After phase A it was 5,018 passed |
| Migration dry run | lists exactly `20261215050000_sec_cr015_bell_follow_up_guard.sql` as pending |

## What phase B adds

- Contract (coordinator): bell kind `follow_up_due` in `lib/contracts/notifications.ts` (ten kinds now).
- Back end (WS-BE): `lib/domain/notifications.ts` (`buildEvents` with `isFollowUpDue`), `lib/server/notifications-store.ts` (reads `outreach_messages` with the service role, filtered by organization; port gets a required `today`), `lib/server/notifications-service.ts` (uses the outreach clock), new migration `20261215050000_sec_cr015_bell_follow_up_guard.sql` (replaces the read-mark guard function with the same body plus the tenth kind; the coordinator diffed it against the original: one changed line). Tests: `lib/server/cr015-bell-api.test.ts` (19), `lib/domain/notifications.test.ts` (+11), `tests/security/sql-policies-cr015-bell.test.ts`, and the minimal edits to `tests/security/notifications-cr012.test.ts` and `sql-policies-cr012.test.ts` (the key pattern is read from the latest migration that defines the function).
- Screens (WS-FE): `components/outreach/FollowUp.tsx`, quick picks in Mark as sent (No reminder, In 3 / 5 / 7 days counted from today, Pick a date), a follow-up editor on the Outreach page rows, the phone cards and the approval view (Reviewer and Admin; hidden after REPLIED, MEETING or BOUNCED; Researchers read only), the bell item (title, detail, link to `/outreach?filter=due`) and the practice-mode feed. 70 new UI tests (`components lib/ui`: 1,113 passed).
- Practice-mode browser check (WS-FE, `coord-mock`, 1280 px, 375 px and a Researcher view): quick picks and date refusal, editing and clearing, the Due chip and pill counts, the bell item, marking it read, no horizontal overflow. The agent reported no new console errors.

## Not run

- The migration (needs the owner's separate yes), the live tests for the bell (`CR015-B01`), and a production build.
- `tests/security/rls-cr012.test.ts` (live) lists the nine accepted kinds: `follow_up_due` is added after the migration is applied.
- `project-docs/security/rls-matrix.md` still says "nine kinds" (to update after the apply).

## Known limits

- The browser counts "today" in the viewer's calendar day and the server in UTC. In a time zone behind UTC, late in the day, "Pick a date" with today's local date can be 400 (the server's plain message is shown). The quick picks (3 days and up) are not affected.
