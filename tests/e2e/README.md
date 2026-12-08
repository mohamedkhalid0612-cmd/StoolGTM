# End-to-end tests (WS-QA): layout and M1 scenarios

Playwright runs against OUR OWN app only, never third-party sites. The tooling was added in CR-012 (coordinator, test-tooling PR):
`@playwright/test`, `@axe-core/playwright` and `lighthouse` (dev dependencies, pinned), the root `playwright.config.ts` and
`scripts/e2e/`. Specs are `*.spec.ts`, so Vitest (which runs only `*.test.ts(x)`) never picks them up.

## Running

```
npm run e2e:build      # mock build into .next-e2e (the app's /api calls get sample data in the browser); rebuild after code changes
npm run e2e            # every spec at 375, 768, 1024, 1280 and 1440 px; starts the mock build on port 3100 itself
npm run e2e -- --project=w375 tests/e2e/specs/smoke.spec.ts   # one width, one file
npm run lighthouse     # Landing, Sign in, Home, Companies, Find companies on phone and desktop; fails below 85
```

* **Browser:** locally the installed Google Chrome (`E2E_CHANNEL=chrome`, the default, no download). CI and anyone without Chrome
  use Playwright's Chromium: `npm run e2e:install` once, then `E2E_CHANNEL=chromium`.
* **Mock build:** `.next-e2e` is its own build folder (`NEXT_DIST_DIR`, CR-012 G4-5), so it never touches the `.next` of a
  running server. `scripts/e2e/mock-build.mjs --serve` refuses a folder that was not made as a mock build.
* **Lighthouse on a running mock server:** `E2E_LH_BASE_URL=http://localhost:3101 npm run lighthouse` (localhost only; the
  script refuses a server that is not a mock build). It does not read `APP_BASE_URL`, which points at the real app on 3055.
* **Type check after a mock build:** `next build` points the git-ignored `next-env.d.ts` at `.next-e2e`; the next `npm run dev`
  or `npm run build` points it back.
* **Sample session:** the mock build starts signed in as an admin of "Northwind Agency (sample)". A spec changes the role or signs
  out through the sample session in `sessionStorage` (key `stoolgtm.mock.v1`) before the page loads, and loads sample data with
  `?mock-seed=` (see `lib/ui/mocks/state.ts`).
* **Real mode** (gate G6 only): `E2E_MODE=real APP_BASE_URL=http://localhost:3055 npm run e2e`. One worker; only a server on this
  computer is accepted. Real runs use a separate `test_<runId>_e2e` organisation that is deleted at the end.
* **Reports:** `playwright-report/`, `test-results/` and `lighthouse-report/` (all git-ignored). CI uploads them when the advisory
  `e2e-mock` job fails.
* **Known today:** the app has no icon yet (the logo is still missing, AS-04), so every page's `/favicon.ico` request is a 404.
  The smoke spec names it; the acceptance suite (AC70) does not ignore it. The "S" tab icon comes with the new app shell (P-46).
* **Lighthouse today (2026-12-08, mock build, before the redesign):** every desktop score is at least 85, and so are Landing and
  Sign in on phones. On phones Home, Companies and Find companies score 71 to 74 for performance (LCP about 4.6 to 4.8 s, blocking
  time 400 to 510 ms). Their largest element is the page heading, which needs `/api/me`. In the mock build that call waits for the
  sample API code and the sample data (about 125 KiB, loaded after the page script), which the real app never loads. The blocking
  time is React rendering the page. AC71 asks for at least 85, so this is open for the redesign and the batch test (G6).

## Folder layout

```
tests/e2e/
  README.md     this file
  specs/        *.spec.ts, one file per scenario below (added once Playwright is installed)
  pages/        page objects (SignInPage, OrgSetupPage, IcpFormPage, MembersPage)
  support/      auth helper that reuses tests/support/supabase.ts to create test_ orgs and users and always clean up
```

Tests must use `createTestOrg` / `createTestUser` from `tests/support/supabase.ts` (names `test_<runId>_...`, synthetic `.example` emails) and call `cleanup()` in `afterAll`.

## M1 scenarios

| ID | Requirement | Scenario | Pass criteria |
|----|-------------|----------|---------------|
| E2E-M1-01 | FR-ORG-1, AC01 | Sign up, create organization (`test_<runId>_...`), land on empty ICP screen, fill X8 (`ICP_X8` in `tests/fixtures/index.ts`), save | ICP v1 shown; "Start research" enabled; user is Admin |
| E2E-M1-02 | AC02 | New organization without ICP | Research action disabled with the message "Set up an ICP first" |
| E2E-M1-03 | FR-ICP-1, T-M1-05 | Submit empty ICP form | Field-level messages next to industries and countries; nothing saved |
| E2E-M1-04 (T-M1-06) | NFR-A11Y-2 | Complete sign-up, organization and ICP with the keyboard only | Possible without a mouse; visible focus ring; logical tab order; focus moves to the first error on invalid submit |
| E2E-M1-05 (T-M1-07) | NFR-A11Y-4 | axe-core on sign-in, organization setup, members, ICP | No `color-contrast` violations and no critical violations |
| E2E-M1-06 (T-M1-08) | FORECAST | Open shell, members and ICP at 375 px | Usable; `document.documentElement.scrollWidth <= window.innerWidth` (no horizontal scroll) |
| E2E-M1-07 | AC27 | Researcher opens Members and ICP edit | Admin actions hidden or disabled; direct navigation shows a "not allowed" state |
| E2E-M1-08 | T-M1-04, NFR-SEC-6 | Clear the session cookie, then save ICP | Redirect to sign-in; nothing saved |
