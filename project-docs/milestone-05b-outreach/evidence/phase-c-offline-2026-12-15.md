# CR-015 phase C: offline checks (2026-12-15)

> Phase C = campaigns (decisions 8 and 9; kickoff section "Phase C design"). Work was paused by the owner part-way ("pause all works for now") and resumed on "resume work". Run by the coordinator on the combined work of WS-BE, WS-FE and WS-QA in the worktree `coordinator-main`. Nothing committed; the two campaign migrations are NOT applied; no live test has run; `next build` was not run (apps on ports 3055 and 3057 still run the phase B build, and must not be rebuilt with campaign code before the migrations are applied: Mark as sent would answer 500).

| Check | Result |
|-------|--------|
| `tsc --noEmit` | exit 0 |
| `eslint .` | 0 errors; 7 warnings, all in `lib/research/discovery/` (unchanged since before CR-015) |
| Safety scan | passed: 1,250 files, rules S1 to S14, S18 to S20, S21 |
| Full offline suite | 243 files passed, 101 skipped (opt-in or live); **5,423 tests passed, 0 failed**, 1,031 skipped. After phase B it was 5,132 passed |
| Migration dry run | lists exactly `20261215070000_be_cr015_campaigns.sql` and `20261215090000_sec_cr015_campaigns_guard.sql` as pending |

## What phase C adds

- Contract (coordinator): `lib/contracts/campaign.ts` (campaign inputs and views, funnel, fixed messages, limits), `CampaignRef` and the `campaign` fields in `lib/contracts/outreach.ts`; `CAMPAIGN_ARCHIVED_REMOVE_MESSAGE` added after the back end asked for it. Tests `lib/contracts/campaign.test.ts`.
- Back end (WS-BE): `lib/domain/campaign.ts`, `lib/server/campaign-{store,service,refs}.ts`, routes `app/api/campaigns/**` (list, create, detail, patch, add companies, remove a company), Mark as sent copies the company's active campaign, the Outreach list filters by `campaign_id`, audit with ids and counts only. Tests: 140 in four files (domain 24, API 63, store 12, SQL text 41).
- Migrations (written, NOT applied; the coordinator read both in full and diffed the replaced outreach guard against phase A: exactly one added block, the campaign rule): `20261215070000_be_cr015_campaigns.sql` (tables `campaigns` and `campaign_companies`, partial unique indexes, the foreign key from `outreach_messages.campaign_id` ON DELETE SET NULL) and `20261215090000_sec_cr015_campaigns_guard.sql` (deny-by-default grants, guards, the archive trigger that frees members in the same transaction, the replaced outreach guard).
- Screens (WS-FE): Campaigns list and detail pages (funnel bars, members, rename, archive with a confirm), tick boxes and "Add to campaign" on the Companies list, "Add the new companies to a campaign" on a confirmed Discover run, the campaign on the company page, on sent messages and as a chip on the Outreach page; practice-mode mocks and seed. 130 new UI tests. Practice-mode browser check (Admin and Researcher, 1280 and 375 px): all as designed; five layout and focus bugs were found and fixed in the check (see below).
- Live tests (WS-QA, written but NOT run): `tests/acceptance/CR015-C01.test.ts` (26), `CR015-C02.test.ts` (18), `tests/security/rls-cr015-campaigns.test.ts` (20), plus an always-on offline selftest of the oracle (12). They skip cleanly without credentials.

## Changes outside the brief (reviewed)

- `components/shell/AppShell.tsx`: the twelve nav pills of an Admin overflowed the header at 1280 px; the pill padding and font size are tighter up to 1536 px, where the original spacing returns.
- `components/ui/SegmentedControl.tsx`: optional `wrap` prop for the long "Email and LinkedIn" label on a phone.
- `lib/domain/draft-states.ts`: two read-only lists of draft states (DRAFT_READY_OR_LATER, APPROVED_OR_LATER) moved there so the P7 test ("code that runs without a person never names APPROVED") keeps its allow-list unchanged.

## Not run

- The migrations, the live tests, a production build, a signed-in browser check of the real app.
- The QA agent's notes on weak spots (none blocking): the `companies_freed` number in the archive audit row is read before the update and can be one low under a race; in a lost add race `skipped[].campaign` can be null (the contract allows it); a removal from an archived campaign answers the archived message before "not a member"; the name uniqueness is `lower()` in Postgres and `toLowerCase()` in code (exotic Unicode could differ).
