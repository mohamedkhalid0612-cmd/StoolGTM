# M3: Research Pipeline: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M3-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M3-A01 | AC11 | **Bad site** (US06) | S08 `ironclad.example` (403) | Run the AC11 acceptance suite | No retry; `RESTRICTED`; no draft | — | NOT RUN | — | Log: `SITE_INACCESSIBLE` |
| T-M3-A02 | AC12 | **Bad site** (US07) | S09 `quietpine.example` (robots disallow all) | Run the AC12 acceptance suite | 0 pages fetched; `RESTRICTED` | — | NOT RUN | — | Log: `ROBOTS_DISALLOWED` |
| T-M3-A03 | AC13 | **Bad site** (US07) | X4 cross-domain redirect | Run the AC13 acceptance suite | Stop at redirect; `parking.example` never fetched; `RESTRICTED` (`DOMAIN_REDIRECT`) | — | NOT RUN | — | Log: `DOMAIN_REDIRECT_BLOCKED` |
| T-M3-A04 | AC14 | **Bad site** (US07) | S03 `ghostworks.invalid` | Run the AC14 acceptance suite | `UNREACHABLE`; no draft | — | NOT RUN | — | Log: `DOMAIN_UNRESOLVED` |
| T-M3-A05 | AC33 | Cancellation (US15) | X7: cancel the S15 run | Run the AC33 acceptance suite | Stops before next fetch; findings kept as `PARTIAL`; `CANCELLED`; no draft | — | NOT RUN | — | Log: `RUN_CANCELLED` |
| T-M3-01 | FR-RES-2 | Never more than 10 pages | Site with 30 links | Run research | ≤10 fetches | — | NOT RUN | — | |
| T-M3-02 | FR-RES-2 | 1 request per second per domain | — | Measure fetch timestamps | Gaps ≥ 1 s | — | NOT RUN | — | |
| T-M3-03 | FR-RES-3 | Basic proxy only | — | Inspect every Firecrawl call | `proxy` = basic on all calls | — | NOT RUN | — | |
| T-M3-04 | FR-RES-4 | No retry on 429 | Site returns 429 | Run research | Exactly one attempt; RESTRICTED | — | NOT RUN | — | |
| T-M3-05 | NFR-REL-2 | Worker failure retried then FAILED | Function throws | Run | 3 attempts then FAILED with plain message | — | NOT RUN | — | |
| T-M3-06 | FR-DUP-5 | Concurrent start | — | Two users start research at once | One run | — | NOT RUN | — | |
| T-M3-07 | FORECAST | Provider downtime | Firecrawl mock 503 | Run | Retries then queue waits; nothing lost | — | NOT RUN | — | |
| T-M3-08 | FORECAST | Changed payload | Firecrawl mock adds/removes fields | Run | Zod rejects safely; logged; no crash | — | NOT RUN | — | |

## Results (coordinator, 2026-11-24)

Live suites against the Supabase dev project (five M3 migrations applied), app as a production build started as a live-test server (`STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess MOCK_RUN_SLEEP_MS=400`), `vitest run tests/security tests/acceptance --no-file-parallelism`, Node 22: **38 files passed, 1 skipped; 432 tests passed, 5 skipped; 0 failed.** Offline: 732 passed, 278 skipped. No test data left behind.

| Case | Result |
|------|--------|
| AC11 403 and 429 are not retried; RESTRICTED; run log shows robots decision and status | PASS (live, fixtures) |
| AC12 robots.txt disallows: 0 pages, RESTRICTED, ROBOTS_DISALLOWED logged | PASS (live, fixtures) |
| AC13 redirect to another domain: stop, `parking.example` never fetched, RESTRICTED, DOMAIN_REDIRECT_BLOCKED | PASS (live, fixtures) |
| AC14 host does not resolve: UNREACHABLE, 0 pages, no draft | PASS (live, fixtures) |
| AC33 cancel stops before the next fetch, PARTIAL kept, CANCELLED, no draft (including mid-run) | PASS (live, slowed mock) |
| AC08 second start returns the active run; AC09, AC10, AC19, AC02 research halves | PASS (live) |
| 0 stealth or auto-proxy calls | PASS (scan S2/S12 plus live proxy test) |
| Cap reached: 409 and CAP_REACHED; NFR-PERF-2 on fixtures | PASS (live) |
| RLS, grants, consistency guard, queue functions not callable by `anon` or `authenticated` | PASS (live DB audit) |
| **Real Firecrawl** on `firecrawl.dev`: 10 pages, basic proxy, own domain only, at least 0.9 s between requests, robots logged first, no page text in the log, RESEARCHED | PASS (live, `tests/acceptance/M3-real-firecrawl.test.ts`) |
| Production queue path: enqueue, pg_cron wake, Edge Function `research-company` | NOT RUN (function not deployed; Vault secrets not created) |
| NFR-PERF-4 throughput; NFR-REL-3 outage behaviour with the real queue | NOT MEASURED |
