# M7: Staging Release & Alpha Readiness: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M7-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M7-01 | NFR-REL-4 | Backup restore | Staging data | Restore to a new project | Data intact | — | NOT RUN | — | |
| T-M7-02 | SMOKE | Smoke after deploy | Deployed | Health, login, one import | All OK | — | NOT RUN | — | |
| T-M7-03 | E2E | Worked example | Staging + keys | Run PRD §4.3 Northwind flow | Matches expected outcomes | — | NOT RUN | — | |
| T-M7-04 | FORECAST | Space sleeps | Idle Space | Wake via request; jobs continue in Supabase | UI resumes; jobs unaffected | — | NOT RUN | — | |
