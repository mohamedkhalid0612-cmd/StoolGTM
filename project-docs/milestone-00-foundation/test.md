# M0: Foundation & Contracts (no UI): Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M0-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M0-01 | NFR-SEC-5 | No secrets committed | Repo initialised | Run secret scan in CI | 0 findings | — | NOT RUN | — | |
| T-M0-02 | REQ-M0-CI | CI pipeline runs | Scaffold pushed | Open a PR | Lint, typecheck, unit, safety scan all run and pass | — | NOT RUN | — | |
| T-M0-03 | AN-10 | Email regex agrees between Zod and Postgres | Contracts + schema draft | Run SP-04 on 20 sample addresses incl. AC19–AC21 fixtures | Identical accept/reject results | — | NOT RUN | — | |
| T-M0-04 | AN-07 | Research run fits in one Edge Function run | Supabase local | SP-01 with 10 mocked 1-second pages + mocked Claude delay | Completes under the platform limit with margin; limit value recorded | — | NOT RUN | — | |
| T-M0-05 | AN-08 | SDKs run in Deno | Supabase local | SP-02 minimal function | Function returns mocked Claude and Firecrawl responses | — | NOT RUN | — | |
| T-M0-06 | RK17 | Queue redelivery | Supabase local | SP-03: enqueue, fail once, observe | Message redelivered; processed once | — | NOT RUN | — | |
| T-M0-07 | P-03 | No UI before the gate | Scaffold | Inspect `app/(ui)` | Only placeholder route, no styled screens | — | NOT RUN | — | |
