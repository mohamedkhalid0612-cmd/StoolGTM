# End-to-end tests (WS-QA): layout and M1 scenarios

**No Playwright code exists yet**: Playwright is not installed and WS-QA may not change `package.json`.
Playwright runs against OUR OWN app only, never third-party sites.

## Packages the coordinator must add (dev dependencies, versions pinned by the coordinator)

* `@playwright/test`
* `@axe-core/playwright` (accessibility, T-M1-07)
* an `e2e` npm script (for example `node node_modules/@playwright/test/cli.js test`) and a root `playwright.config.ts` with
  `testDir: "tests/e2e/specs"`, `baseURL` from `APP_BASE_URL`, and projects `desktop` (1280x800) and `narrow` (375x812).
  Install browsers with `node node_modules/@playwright/test/cli.js install chromium` (not `npx`: the repo path contains `&`).
* Vitest must not pick up Playwright specs: name them `*.spec.ts` (Vitest includes only `*.test.ts(x)`), so no config change is needed.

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
