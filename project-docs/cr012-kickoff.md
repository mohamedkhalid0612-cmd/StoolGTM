# CR-012 Kickoff Pack: Bento redesign, top bar and four new features

> Status: **APPROVED 2026-12-08 (gate G4, P-44): build (G5) started.** The owner approved `change-requests.md` CR-012 and G4-1 to G4-11 as recommended. Approved so far: palette (G1, P-41), elements (G2, P-42), every page board and all its choices as drawn (G3, P-43; 195 choices listed in `cr012-page-choices.md`; the four that the first list missed were confirmed at G4). Design canvas: artifact `Gnv51zTmw61BLdLRZPzDMK`, version `1796645828-4d72`. Design system: `design-direction.md` §2.

## What it delivers

1. The **"Deep Teal & Jade"** design system on every screen, through tokens (no hard-coded colours), with the old class names kept as aliases.
2. A **top bar** in place of the sidebar: logo, pill navigation (Menu button below 1,280 px), search, bell, avatar menu. "Add companies" sits in the Home and Companies headers (admins and researchers) and opens the Import page.
3. **Bento pages** for landing, sign in, create account, onboarding, Home, ICP and review, Offers, Find companies, Import (CSV, by hand, detail), Companies, company detail, Holds, Lists, Members, and new not-found, error and loading pages, exactly as on the G3 boards.
4. Four new features: **search** (companies and page shortcuts, Ctrl/Cmd + K), a **date range with comparison** on Home, a **notifications bell**, and an **AI "explore next" box** on Home that answers only from the organisation's own numbers.
5. **Test tooling** and the **batch test** (G6) that clicks every control on every page (at 1,280 and 375 px) and checks layout, accessibility and menus at five widths.
6. Four small additions to existing routes that approved G3 choices need (decision 15).

Nothing in the PRD's rules changes: verified facts only, company level only, nothing is sent automatically, every role and organisation check stays.

## Design decisions (coordinator, binding once G4 is approved)

1. **Next 16 rules** (read `node_modules/next/dist/docs/` first): `cacheComponents` is on, so no `dynamic` segment config; `requireUser()` runs before any `Date.now()`; no `use cache` on organisation data; `params` stays a `Promise`; URL-state components sit inside `<Suspense>`.
2. **Charts and history read timestamps that are never rewritten:** companies added (`companies.created_at`), imports (`import_jobs`), research started and finished (`research_runs.created_at`, `ended_at`), company searches and confirmed shortlists (`discovery_runs`), manual holds placed and released (`holds`), offers selected (`offer_selections.selected_at`), ICP versions saved. Never `scores.created_at`, replaced findings or `research_runs.status`. There is no company status history, so there is no "status over time" chart.
3. **Notifications and charts never read the audit log** (admins only, FR-LOG-4). The bell's events come from the business tables above, 30 days back; automatic import holds are left out so a large import does not flood the bell.
4. **Read state per person:** `notification_cursors(org_id, user_id, read_all_at)` and `notification_reads(org_id, user_id, event_key, event_at, read_at)`. Unread = newer than `read_all_at` and not in `notification_reads`. "Mark all as read" moves the cursor forward and deletes older read rows. The server reaches both tables with the service role, always filtered by the signed-in user and organisation. A key from another organisation returns 404 (same body as an unknown key), writes nothing, and audits `CROSS_ORG_ACCESS_DENIED`. The bell checks every 60 s and when the tab gets focus.
5. **Activity:** pure bucketing in `lib/domain/activity.ts` (`localDate` with `Intl.DateTimeFormat.formatToParts`, Monday weeks, partial buckets flagged); the fetch window is padded so every UTC offset from −12 to +14 hours is covered; `pct` is null when the earlier value is 0 ("New" in the UI); range at most 366 days; time zone checked with `Intl.DateTimeFormat`.
6. **Summary:** `GET /api/dashboard/summary` returns `companies_by_status`, `companies_total`, `holds_open`, `research_active` and replaces the per-status count calls in `DashboardView.tsx` (one per tile) and the 15 in `CompanyStatusSummary.tsx`. No usage or cap numbers (those wait for M6 `/api/usage`).
7. **Search:** no new route. `GET /api/companies?q=&page_size=5` (name and domain, all roles) after 2 characters with a 250 ms pause; page shortcuts are matched in the browser.
8. **AI box (all roles):** the server builds a fact sheet (`lib/domain/insights-facts.ts`) of numbers with code-written labels only: counts by status, added in 7 and 30 days, research running, finished and failed, research used against the monthly cap, open holds, imports, ICP complete and confidence, offers selected, company searches against the daily limit, latest shortlist. Order in `POST /api/insights/ask`: resolve the provider (503 if none) → audit `INSIGHTS_ASK_STARTED` and count (429 above 20 per organisation per 24 hours; the question text is never stored) → build the sheet → generate (prompt `insights-v1`, JSON only, no tools) → guard (`lib/ai/insights-guard.ts`) → the server resolves `numbers_used` from the cited fact ids → audit answered or failed. After a second guard rejection the box shows the rules answer from `lib/ai/insights-mock.ts`, labelled as such. Next steps are only real product actions (start research, retry failed research, review conflicts, review holds, import, find companies, confirm the shortlist, complete the ICP, choose an offer, review researched companies), each with its precondition checked.
9. **AI provider:** copy of the `resolveOffersAi` seam (`lib/server/insights-ai.ts`); development uses the Claude Code queue (`"insights"` added to `AiTaskKind`, the fact sheet stored in the task, the answer checked against that stored sheet, `scripts/ai-tasks.mjs` gets an `insights` branch). `mock` and `claude-code` need `STOOL_ALLOW_DEV_PROVIDERS=1` in production; `anthropic` stays off (P-23).
10. **Insight card:** plain code (`lib/ui/insights.ts`), up to three true facts from the organisation's numbers, each linking to the filtered page. No AI, no autoplay.
11. **Tokens:** three layers in `app/globals.css`: `--p-*` palette (the only raw colours), `@theme inline` semantic tokens plus the legacy names as aliases, and non-colour tokens (radius, shadows, display and KPI sizes). Chart colours come from `lib/ui/chart-palette.ts` (literal class maps with a pattern per series). `lib/ui/tokens.test.ts` reads the palette from `globals.css` and fails if a text pair is below 4.5:1 or a UI pair below 3:1. Every raw colour (hex or `rgb()`) in `CompanyStatusSummary`, `HoldsView`, `SearchSummary`, `CriteriaFilter`, `IcpSummary`, `ImportView`, `LandingPage` and `AuthPanel` becomes a token.
12. **Permissions in one place:** `lib/ui/permissions.ts` `can(roles, "import" | "research" | "review" | "admin")`; Members = admin; "Add companies" = admin or researcher. A reviewer never sees either.
13. **Phones:** below 768 px every table becomes a card list with the same data and actions; from 768 px tables keep their labelled `relative overflow-x-auto` region.
14. **No new runtime dependency.** Charts are SVG and CSS; motion uses Framer Motion (P-17). Dev only: `@playwright/test`, `@axe-core/playwright`, `lighthouse`.
15. **Additions to existing routes (approved at G3, no migration):** `GET /api/icp` returns who saved each ICP version as their email (today an internal user number, and only admins can read the member list): ICP choice H1. · `GET /api/icp` tells admins how many of the 5 website reads (`ICP_GENERATIONS_PER_DAY`) were used in the last 24 hours: ICP choice "show website reads", also used by the confirm step C1. · `GET /api/offers` returns how many of the 10 offer drafts (`OFFER_GENERATIONS_PER_DAY`) were used in the last 24 hours: Offers choice D1. · The held list (`GET /api/companies?status=ON_HOLD`) returns who placed each open hold (you, a teammate, or automatically) and when, from `holds.placed_by` and `placed_at`, which already exist: Holds and Lists choice 2 A. Each keeps today's role and organisation checks.

## Migration blocks (G4-1)

| WS | Block | Files |
|----|-------|-------|
| WS-BE | `20261208010000` to `20261208019999` | `…_be_cr012_dashboard_indexes.sql` (`(org_id, ts desc)` on the timestamps of decision 2); `…_be_cr012_notifications.sql` (the two tables of decision 4, RLS enabled in the same file) |
| WS-SEC | `20261208030000` to `20261208039999` (sorts after the BE one) | `…_sec_cr012_notifications_grants.sql` (revoke anon and authenticated; service role only); `…_sec_cr012_notifications_guard.sql` (`private.cr012_check_notification_owner()`: active membership, valid key format) |

Each migration is applied to Supabase **only after the owner's separate yes**.

## PR sequence (merge order; each PR: implement → independent review for correctness, accessibility and security → fix → `npm run check` and `npm run build`)

| # | Branch | Contents | Owner stream |
|---|--------|----------|--------------|
| 1 | `docs/cr012-bento-redesign` | This pack, CR-012, `design-direction.md` §2, decisions P-41 to P-43, `cr012-page-choices.md` | Coordinator |
| 2 | `coord/cr012-dashboard-contracts` | `lib/contracts/dashboard.ts`, `notifications.ts`, `insights.ts` (relative imports so `lib/ai` can use it), exported from `lib/contracts/index.ts`, plus the fields of decision 15 in `icp.ts`, `offers.ts` and the company list; contract tests. No new error codes | Coordinator |
| 3 | `coord/cr012-test-tooling` + `ws/qa/cr012-e2e-baseline` | Dev dependencies, `e2e` / `e2e:install` / `lighthouse` scripts (`node node_modules/...`), `playwright.config.ts`, `next.config.ts` `distDir` from `NEXT_DIST_DIR` (G4-5), CI job `e2e-mock` (advisory, G4-10); then the baseline suite against **today's** UI, before any redesign | Coordinator, WS-QA |
| 4 | `ws/be/cr012-activity`, `ws/be/cr012-notifications`, `ws/be/cr012-insights-api`, `ws/be/cr012-g3-fields` | Routes, services, stores, the four additions of decision 15 (`store.ts`, `fake-store.ts`, `supabase-store.ts`), BE migrations, route tests | WS-BE |
| 5 | `ws/ai/cr012-insights`, then `ws/be/cr012-insights-join` | Prompt, guard, mock, queue kind; then the route wired to the AI | WS-AI, WS-BE |
| 6 | `ws/sec/cr012-notifications-rls` | SEC migrations, offline policy test, live RLS test, cross-organisation route tests, `project-docs/security/rls-matrix.md`; both new tables added to `ORG_TABLES` in `AC30.test.ts` | WS-SEC |
| 7 | `ws/fe/cr012-*` (in this order) | Tokens, chart palette and font → shell (top bar, pill nav, Menu sheet, account menu) → UI primitives → charts → not-found, error and loading pages (G4-6) → pages (Home; Companies, detail and Holds; Import, Lists and Members; ICP, Offers and Find companies; Landing; sign in, create account and onboarding) → features (date range and activity, search, notifications, AI box) with mock handlers and seeds | WS-FE |
| 8 | `ws/qa/cr012-acceptance` | AC67 to AC71, the full e2e suite, the batch-test report in `docs/` | WS-QA |

Every branch starts from a freshly fetched `origin/main` (ERR-CO-052). Stacked PRs say in their body what they are stacked on.

## Acceptance cases (G4-9)

| AC | Check |
|----|-------|
| AC67 | Activity and summary: counts and buckets match the seeded rows for each time zone tested (London and New York across daylight saving, +5:30, +5:45, 23:30 UTC rolling to the next local day, Monday weeks, 29 February); the comparison period is the right one; `pct` is null when the earlier value is 0; the summary equals the per-status counts; another organisation's rows never appear; the four additions of decision 15 return the right values to the right roles (website reads for admins only) and nothing from another organisation |
| AC68 | Notifications: each person has their own unread count; marking one or all as read never moves the cursor back; a key from another organisation returns 404 with the same body as an unknown key, writes nothing and audits `CROSS_ORG_ACCESS_DENIED`; users cannot read or write the two tables directly |
| AC69 | AI box: no provider → 503; the 21st question in 24 hours → 429, counted before the AI is called; the question text is in no table and no audit row; every number shown comes from the fact sheet; each guard rejection reason is covered; the mock answer always passes the guard |
| AC70 | Redesigned UI: every page and every role at 375, 768, 1024, 1280 and 1440 px has no horizontal overflow, no axe violation (WCAG 2.0/2.1/2.2 A and AA), no console error, no failed or unmocked request; at 1,280 and 375 px every visible control does something (no dead control); menus and dialogs close on Escape and return focus; motion is off under reduced motion; a reviewer sees no "Add companies" and no Members |
| AC71 | Tokens: every text pair at least 4.5:1 and every UI pair at least 3:1 (from `globals.css`); no raw colour (hex or `rgb()`) in a component outside the token files; every token keeps the distance rules of appendix A from the sampled reference colours; Lighthouse at least 85 on Landing, Sign in, Home, Companies and Find companies (mobile and desktop, mock build) |

## Batch test (gate G6)

1. **Mock run:** the full crawler at 1280 and 375 px, layout, axe and menu checks at all five widths, every seed (empty, failed, stale, shortlist, activity …) and every role (`?mock-roles=`, mock builds only), plus Lighthouse.
2. **Migrations** applied with the owner's yes, then AC67 to AC71 one file at a time.
3. **Real run** on port 3055 with a separate test organisation (`test_<runId>_e2e`, admin, researcher and reviewer users): every control clicked; each paid or external action exactly once (ICP generation, offers generation, one company search, one research, one AI question); the test organisation is deleted at the end. Stopping the owner's 3055 server needs the owner's yes, and the server is restored with the documented real-mode command afterwards.
4. The report lists every page × width × control result, every axe or console finding, the Lighthouse scores and anything not covered. No result is called clean without checking the raw output.

## Standing rules

As in `cr008-kickoff.md`: worktree, branch per the table above, `npm ci`, `node node_modules/...` (never `npx`), the Write tool for files with regexes (ERR-CO-035), `npm run check` in the foreground before each commit, no real network, search or AI call in any unit test, no credentials in worktrees, errors in `errors-log.md`. The redesign never changes a feature's behaviour or wording unless `cr012-page-choices.md` says so; anything the boards do not show is asked, not invented.

## Appendix A: reference colours sampled at G1 (for AC71)

These are the colours sampled from the five reference screenshots on 2026-12-03 and used to check every token at G1. Distance is CIEDE2000 (ΔE00; about 2 is just noticeable side by side). Rules: brand, accent, chart and insight colours at least 10 from every sampled colour; soft tints (`*-soft`) and `chart-6` at least 5; neutral tokens (surfaces, lines, ink) at least 3 from the neutral samples and the colour samples. White and the shared `danger`, `danger-soft`, `warning`, `warning-soft` tokens are exempt (every app uses them).

**Colour samples (107):** `#08A020`, `#08A028`, `#08A820`, `#08A828`, `#10A028`, `#10A828`, `#1848E4`, `#1854E4`, `#1860F0`, `#186CF0`, `#186CFC`, `#2478FC`, `#3084FC`, `#3C78B4`, `#3C84F0`, `#3C84FC`, `#4884B4`, `#4890FC`, `#5490C0`, `#5490F0`, `#6048C0`, `#6048C8`, `#6048D0`, `#609CC0`, `#609CF0`, `#6840B0`, `#6CA8F0`, `#783898`, `#7860D0`, `#78A8E4`, `#78A8F0`, `#80C0D0`, `#84A8F0`, `#84B4F0`, `#90B4F0`, `#90B8F0`, `#90C0F0`, `#98C0F0`, `#98D8A0`, `#98D8A8`, `#9CB4F0`, `#9CC0F0`, `#9CCCF0`, `#A090D8`, `#A0C0F0`, `#A8C0F0`, `#A8C8F0`, `#A8CCF0`, `#A8E0F0`, `#B0C8F0`, `#B0D0F0`, `#B0E8F0`, `#B0E8F8`, `#B4CCE4`, `#B4CCF0`, `#B4CCFC`, `#B4D8F0`, `#B8D0F0`, `#B8E0E8`, `#B8E8F0`, `#C0CCE4`, `#C0CCF0`, `#C0D8E4`, `#C0D8F0`, `#C0E0E8`, `#C0E4F0`, `#C0E4FC`, `#C0E8F0`, `#C8C0F0`, `#CCD8F0`, `#CCE4F0`, `#CCE4FC`, `#D09880`, `#D8906C`, `#D89070`, `#D89878`, `#D8E4F0`, `#D8E4FC`, `#D8F0F0`, `#D8F0FC`, `#E0D0A0`, `#E0D8A8`, `#E4F0FC`, `#E82878`, `#E83078`, `#E8C098`, `#E8D8A0`, `#E8D8A8`, `#E8E0B0`, `#F02078`, `#F02878`, `#F070A0`, `#F0C898`, `#F0C8A0`, `#F0CCD8`, `#F0D8D8`, `#F0D8E4`, `#F0E0A8`, `#F8A0C8`, `#F8A8D0`, `#F8B8D8`, `#F8C8B0`, `#F8E0B8`, `#F8E8A8`, `#F8E8B0`, `#FCE4C0`, `#FCE4F0`

**Neutral samples (8):** `#F0F0F0`, `#F8F8F8`, `#FCFCFC`, `#E4E4E4`, `#D8D8D8`, `#CCCCCC`, `#000000`, `#1A1A1A`
