# Testing Strategy

## 1. Principles

1. **Only verified results count.** A test is PASS only with real output (CI log, screenshot or recorded command output) linked as evidence. "Should work" is never PASS.
2. **Acceptance cases are the backbone.** PRD §13.10 AC01–AC37 map to milestones; each milestone's `test.md` lists them plus negative, boundary, permission, failure and forecast tests.
3. **Missing credentials never hide a failure.** Tests that need real Firecrawl, Claude or Supabase cloud are marked BLOCKED until keys exist; mock-based versions run meanwhile.
4. **Reserved domains only.** Test data uses `.example` and `.invalid` (RFC 2606); no test can reach a real company. A mock sender is used for any send test; no test sends a real message.

## 2. Test levels and tools

| Level | Tool | Owner | Runs |
|-------|------|-------|------|
| Unit (domain rules, contracts) | Vitest | Code owner (next to the code) | Every PR |
| Component (React) | Vitest + Testing Library | WS-FE | Every PR |
| API / integration | Vitest + Supabase local | WS-BE / WS-QA | Every PR |
| Database and RLS | Vitest + Supabase local (SQL as different users) | WS-SEC | Every PR |
| Pipeline (Edge Functions) | Deno test / Vitest with msw fixture sites, mocked Firecrawl and Claude | WS-AI / WS-QA | Every PR |
| Acceptance (AC01–AC37) | Vitest suites named by AC ID | WS-QA | Every PR touching the milestone; full run at each Green Gate |
| End-to-end | Playwright against our own app only | WS-QA | Green Gates M5–M7 |
| Accessibility | axe-core in Playwright + manual keyboard pass | WS-FE / WS-QA | M1, M5, M6 |
| Performance | Scripted timings (NFR-PERF-1–4) | WS-QA | M6, M7 |
| Safety scans | Script in CI (no send route with F1 off; no stealth proxy option; no banned packages; no secrets in repo) | WS-SEC | Every PR |
| Smoke | Health check + login + one import on staging | WS-QA | M7 and every deploy |

### Database and Edge Function tests without Docker (CR-001)

| Rule | Detail |
|------|--------|
| Where they run | The Supabase cloud **dev** project |
| Isolation | Each test run creates organizations named `test_<run-id>_…` and deletes them in teardown; tests never touch non-test organizations |
| No resets | Never run `supabase db reset` or drop tables in the cloud project |
| Migration check first | CI's database job applies all migrations to a throwaway database on GitHub's runner before anything is pushed to the cloud |
| Edge Functions | Tested after `supabase functions deploy` to the dev project, with mocked external services |

## 3. Test record format (used in every `test.md`)

| Field | Meaning |
|-------|---------|
| Test ID | `T-M<milestone>-<nn>` |
| Requirement ID | PRD FR/NFR/AC ID (or `REQ-…`) |
| Description | What is checked |
| Preconditions | Data and state needed |
| Steps | Actions |
| Expected result | From the PRD |
| Actual result | Filled when run |
| Status | `NOT RUN` · `PASS` · `FAIL` · `BLOCKED` |
| Evidence | Link to CI run, log or screenshot |
| Notes | Anything relevant |

## 4. Forecast scenarios (applied across milestones)

| Scenario | Where tested |
|----------|--------------|
| More users and data: 1,000-row import; 5,000 active companies | M2, M6 |
| Concurrency: two users research the same company; double-click approve/export | M3, M5 |
| Provider rate limits (Firecrawl 429, Claude 429) | M3, M4 |
| Provider downtime / network interruption mid-run | M3, M4 |
| Changed payloads: Firecrawl or Claude returns unexpected fields | M3, M4 |
| Expired session during an action | M1, M5 |
| Duplicate requests: re-delivered queue messages; repeated imports | M2, M3 |
| Slow sites (timeouts near the limit) | M3 |
| Large files and malformed CSV (encoding, extra columns, quotes) | M2 |
| Empty database / first-run screens | M1, M2 |
| Partial and invalid records | M2, M4 |
| User refreshes or leaves during research | M3 |
| Unauthorized URLs (another org's IDs; role escalation) | Every milestone |
| Mobile and narrow viewports | M1, M5 |
| Prompt-injection text in pages and CSV notes | M4, M5 |

## 5. Green Gate

Before the next milestone starts, the coordinator checks and records in `validation-report.md`:

- required implementation complete; acceptance criteria pass; required tests pass
- regression suite passes (all earlier milestones' tests)
- relevant integrations pass (or are BLOCKED only for missing credentials, with mock versions passing)
- data integrity checks pass; no unresolved CRITICAL defect or high-risk blocker
- documentation matches the code; traceability updated

| Result | Meaning |
|--------|---------|
| 🟢 PASS | All of the above verified |
| 🟡 PASS WITH NON-BLOCKING ISSUES | Only non-critical issues remain, each logged in `issues.md` |
| 🔴 FAIL / DO NOT PROCEED | Any critical test FAIL or BLOCKED for reasons other than missing credentials |

A milestone never starts after its predecessor is 🔴.
