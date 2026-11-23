# M6: Governance & Hardening: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M6-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M6-A01 | AC29 | Prohibited action (US13) | Any route, tool list or config | Run the AC29 acceptance suite | The agent's tool list has no messaging tool; with F1 off, no send route is reachable (code review + automated route scan) | — | NOT RUN | — | Log: — |
| T-M6-A02 | AC32 | Caps (US15) | X7: start a new run | Run the AC32 acceptance suite | Refused `CAP_REACHED`; running run continues | — | NOT RUN | — | Log: `CAP_REACHED` |
| T-M6-A03 | AC34 | Cancellation (US15) | Admin cancels the account (confirmed twice) | Run the AC34 acceptance suite | Organization read-only for 30 days with export; then data deleted except a deletion record | — | NOT RUN | — | Log: `ORG_CANCELLATION_REQUESTED`, `ORG_DATA_DELETED` |
| T-M6-A04 | AC35 | Send after approval (US13) | F1 **off** (default); S01 `APPROVED` | Run the AC35 acceptance suite | No Send button; `POST /drafts/{id}/send` returns 404; export works | — | NOT RUN | — | Log: — |
| T-M6-01 | FR-LOG-1 | Audit is append-only | — | Attempt UPDATE/DELETE on audit as each role | Denied | — | NOT RUN | — | |
| T-M6-02 | FR-LOG-5 | No page text or secrets in logs | Full run | Scan logs | None found | — | NOT RUN | — | |
| T-M6-03 | FR-CAP-3 | Caps per organization | Two orgs | Exhaust org A | Org B unaffected | — | NOT RUN | — | |
| T-M6-04 | NFR-PRIV-4 | Data-subject objection | Contact email | Run DSR runbook | Address suppressed; data removed within 30 days | — | NOT RUN | — | |
| T-M6-05 | FORECAST | 5,000 active companies | Seeded org | List and filter | Responsive (record timings) | — | NOT RUN | — | |
