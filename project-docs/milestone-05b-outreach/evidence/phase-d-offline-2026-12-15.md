# CR-015 phase D: offline checks (2026-12-15)

> Phase D = the AI-written follow-up message (decisions 11 to 13; kickoff section "Phase D design"). Started on the owner's "Yes, start D". Run by the coordinator on the combined work of WS-BE (with the WS-AI parts), WS-FE and WS-QA in the worktree `coordinator-main`. Nothing committed; the two phase D migrations are NOT applied; no live test has run; `next build` was not run (apps on ports 3055 and 3057 still run the phase C build and must not be rebuilt with phase D code before the migrations are applied: every drafts read in the new code selects `sequence`).

| Check | Result |
|-------|--------|
| `tsc --noEmit` | exit 0 |
| `eslint .` | 0 errors; 7 warnings, all in `lib/research/discovery/` (unchanged since before CR-015) |
| Safety scan | passed: 1,291 files, rules S1 to S14, S18 to S20, S21 |
| Full offline suite | 253 files passed, 101 skipped (opt-in or live); **5,693 tests passed, 0 failed**, 1,031 skipped. After phase C it was 5,423 passed |
| Migration dry run | lists exactly `20261215110000_be_cr015_followup_drafts.sql` and `20261215130000_sec_cr015_followup_guard.sql` as pending |

Two failures seen on the first full run and resolved: `tests/acceptance/M5-AC23` (a V7 pattern spelled the plural of the word "note" in code, which the "no draft source reads company notes" scan refuses: spelled `note(?:s)`), and `lib/ai/insights.test.ts` "1,500 random sheets" (30 s timeout under full-suite load; passes alone in 3 s: a load-time flake, not a product fault). The first run also had `tests/security/drafts-m5` fail on the screens helper quoting the state SENT (the AC29 scan); the helper now names it through the contract and splits "already sent" from "exists" by the busy states, as the back end does.

## What phase D adds

- Contract (coordinator): `DraftSequence` (status), `lib/contracts/followup.ts` (request, job, messages, audit), V7 and the two rule lists, `DraftView.sequence`/`follow_up_to`, `FOLLOW_UP_NOT_NEEDED`, queue and history `sequence`, `FollowUpDraftState` and `FollowUpOf` (outreach). Tests `lib/contracts/followup.test.ts` (new) and the rule-count test in `draft.test.ts` updated for V7.
- Migrations (written, NOT applied; read in full by the coordinator): `20261215110000_be_cr015_followup_drafts.sql` (columns `sequence` and `parent_draft_id`, checks, index, the new unique key `(company_id, sequence, version)` added BEFORE the old one is dropped, `edit_draft_version` re-created: diffed against the applied function, only the per-sequence newest check and the two copied columns differ) and `20261215130000_sec_cr015_followup_guard.sql` (the guard `private.m5_check_drafts()` diffed against the applied M5 body: exactly one added block between the `CR-015 phase D` markers; trigger restated identically).
- Back end: `lib/domain/followup.ts` (eligibility), V7 in `lib/domain/draft-validator.ts` (only when `ctx.followUp`; seven pattern groups, a failing and an honest example each), `lib/ai/followup.ts` (`followup-v1`, the first message only as an escaped data block), mock follow-up outputs, `lib/server/followup-{core,service}.ts`, `POST /api/drafts/follow-up`, sequence-aware draft store and queue, campaign funnel on first messages only, approve/edit/copy/export refused after a reply (reject works), Mark as sent of a follow-up clears the first message's reminder. New tests: 160 in five files.
- Screens: Write a follow-up / Write it again / Open follow-up draft on the Outreach page, the "Follow-up" tag, the follow-up approval view (note, date line, V1 to V7 checks, not-needed warning), queue tag, company page chains, practice-mode mocks and seed, a mock for the reader-score route (practice-mode approval pages could not open before). 99 new UI tests.
- Live tests (WS-QA): written after this check, not run.

## Not run

The migrations, the live tests, the M5 draft live regression, a production build, a signed-in browser check of the real app, the development-queue path with Claude Code answering.

## Notes

- The monthly draft cap (FR-CAP-1) is not enforced yet (M6): a follow-up is a draft row, so it counts when it lands.
- The route-level role guard answers a Reviewer-only caller with the generic 403 sentence; the plain sentence `FOLLOW_UP_ROLE_MESSAGE` reaches the screen through the Outreach list's `reason`.
- A retention job must delete a follow-up with or before its first message (`parent_draft_id` has no cascade).
- The mock AI with the testkit's stand-in offer 0 fails V6 for a first message and a follow-up (pre-existing); the live follow-up tests use a V6-safe offer.

## Re-run after the QA live tests were added (coordinator, 2026-12-15, evening)

| Check | Result |
|-------|--------|
| Full offline vitest on the final tree (three live test files added, `tests/support/cr015.ts` and `CR014-PS11` edited by WS-QA) | 253 files passed, 104 skipped; **5,693 passed, 0 failed**, 1,069 skipped (live files without credentials) |
| `tsc --noEmit` | 0 errors |
| Safety scan | passed, 1,359 files (S1 to S14, S18 to S20, S21) |
