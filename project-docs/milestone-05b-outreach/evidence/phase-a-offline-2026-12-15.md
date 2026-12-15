# CR-015 phase A: offline checks (2026-12-15)

> Run by the coordinator on the combined work of WS-BE and WS-FE in the worktree `coordinator-main`, after both reported. Nothing was committed, no migration was applied, no live test was run, `next build` was not run (it would replace the build the real-mode app on port 3055 is running from).

| Check | Result |
|-------|--------|
| `tsc --noEmit` | exit 0 |
| `eslint .` | 0 errors; 7 warnings, all in `lib/research/discovery/` (not touched by CR-015) |
| Safety scan | passed: 1,183 files against rules S1 to S14, S18 to S20 and the new S21 (no browser-automation package, no `document.cookie` write) |
| Full offline suite (`vitest run`) | 232 files passed, 90 skipped (opt-in or live); **5,018 tests passed, 0 failed**, 900 skipped. Before CR-015 the offline suite was 4,785 passed |
| New or changed test files | `lib/contracts/outreach.test.ts` (21), `lib/domain/outreach.test.ts` (14), `lib/server/cr015-outreach-api.test.ts` (57), `tests/security/sql-policies-cr015.test.ts` (23, SQL text checks only), `tests/security/safety-scan-cr015.test.ts` (8), `lib/ui/outreach.test.ts` (45), `lib/ui/api-cr015.test.ts` (32), `components/outreach/outreach.test.tsx` (32) |
| Practice-mode browser check (WS-FE, `coord-mock`, 1280 px and 375 px) | Approval view (unsent, sent, blocked by a hold, Researcher view), `/outreach` (table and stacked cards, filters, outcome change), company page section, Home cards: all as designed, no horizontal overflow, no runtime errors. The coordinator re-opened `/outreach` once and saw the same |

## Not run

- The SQL has never run on Postgres (the SQL tests read the text). A dry run in a rolled-back transaction comes first, then the owner's separate yes to apply.
- The live acceptance suites (`C15-*`) and the cross-organization and Data API security suites: they need the table.
- A production build and a signed-in browser check of the real app.

## Coordinator edits to shared test support (reviewed, exact paths only)

- `tests/support/m5.ts`: `OUTREACH_RECORD_PATHS` names the four record-keeping API routes and the `/outreach` page exactly, so the "no send-like path" scan (which flags the word "outreach") still fails for `/api/outreach/run`, `/api/outreach/send` and any other path. `DRAFT_ROUTE_METHODS` gets `/api/drafts/[id]/sent: POST`.
- `tests/security/drafts-m5.test.ts`: `REVIEWED_DRAFT_ROUTES` gets `app/api/drafts/[id]/sent/route.ts: POST` after the coordinator read the route (Reviewer or Admin, one draft by id, no other system called).
