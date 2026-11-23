# M1: Identity, Organizations & App Shell: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M1-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M1-A01 | AC01 | ICP (US01) | No ICP | Run the AC01 acceptance suite | Save X8 → ICP v1; research enabled. Editing → v2; old scores keep `icp_version: 1` | — | PASS (live, dev DB) | — | Log: `ICP_SAVED` ×2 |
| T-M1-A02 | AC02 | ICP (US01) | No ICP | Run the AC02 acceptance suite | Start research → refused "Set up an ICP first" | — | PASS (live, dev DB) | — | Log: `RESEARCH_REFUSED_NO_ICP` |
| T-M1-A03 | AC27 | Approval (US13) | Researcher without Reviewer role clicks Approve (or calls the API) | Run the AC27 acceptance suite | 403; state unchanged | — | PASS (live, dev DB) | — | Log: `ROLE_DENIED` |
| T-M1-A04 | AC30 | **Unauthorized org access** (US14) | X6: U_B requests `c_101` (view, export, approve) | Run the AC30 acceptance suite | 404 on every request; no data in body | — | PASS (live, dev DB) | — | Log: `CROSS_ORG_ACCESS_DENIED` |
| T-M1-01 | FR-ORG-1 | Sign-up creates an organization and Admin | Empty DB | Sign up | Org created; user is Admin; audit event | — | PASS (live, dev DB) | — | |
| T-M1-02 | FR-ORG-2 | Role change is audited and removal is immediate | Org with 2 users | Remove a member; that member calls an API | 401/404; audit entry | — | PASS (live, dev DB) | — | |
| T-M1-03 | NFR-SEC-2 | Cross-org access returns 404 on every M1 route | Two orgs | User B calls each route with org A IDs | 404 with the generic NOT_FOUND error, no organization data, identical to the response for a non-existent id; `CROSS_ORG_ACCESS_DENIED` logged | — | PASS (live, dev DB) | — | |
| T-M1-04 | NFR-SEC-6 | Expired session | Logged in | Expire token; save ICP | Redirect to login; nothing saved | — | PASS (live, dev DB) | — | |
| T-M1-05 | FR-ICP-1 | ICP form validation | Admin | Submit with missing fields | Field-level messages; nothing saved | — | PASS (live, dev DB) | — | |
| T-M1-06 | NFR-A11Y-2 | Keyboard-only ICP flow | — | Complete ICP form with keyboard only | Possible without a mouse | — | NOT RUN (manual keyboard pass pending; see issues.md) | — | |
| T-M1-07 | NFR-A11Y-4 | Contrast | — | Run axe-core | No contrast violations | — | PASS (mock mode, evidence/fe/axe-report.json) | — | |
| T-M1-08 | FORECAST | Narrow viewport | — | Open shell at 375 px | Usable; no horizontal scroll | — | PASS (mock mode, evidence/fe/axe-report.json) | — | |
