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
