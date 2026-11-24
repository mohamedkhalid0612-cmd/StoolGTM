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

## Added by CR-003 (automatic ICP from the website)

| ID | Requirement | Scenario | Expected | Status |
|----|-------------|----------|----------|--------|
| T-M1-C01 | FR-P2-1 | Admin generates an ICP for the fixture site brightpath.example | ICP v1, source website, 4 fields with verified quotes, signals marked AI guess | PASS (offline) |
| T-M1-C02 | FR-P2-1 | Quote not on the page | Downgraded to inferred | PASS (offline) |
| T-M1-C03 | FR-P2-1 | Site says nothing about customers | ICP_NOT_ENOUGH_INFO, nothing saved | PASS (offline) |
| T-M1-C04 | FR-RES-1 | Site robots.txt disallows all | SITE_NOT_READABLE, 0 page reads | PASS (offline) |
| T-M1-C05 | NFR-SEC-7 | Private, loopback or metadata addresses | Rejected | PASS (offline, 15 address cases) |
| T-M1-C06 | NFR-SEC-7 | Page with injection text | Never sent to the AI | PASS (offline) |
| T-M1-C07 | NFR-SEC-3 | Researcher or no session calls generate | 403 / 401 | PASS (offline) |
| T-M1-C08 | NFR-SEC-1 | Admin of another organization generates | Saves only into own organization | PASS (offline) |
| T-M1-C09 | FR-CAP | 6th read in 24 hours | 429 | PASS (offline) |
| T-M1-C10 | FR-P2-1 | AI not configured | 503 AI_NOT_CONFIGURED, no ICP invented | PASS (offline) |
| T-M1-C11 | FR-P2-1 | Live run with real Firecrawl and Claude on a real site | ICP created from the real site | BLOCKED (Anthropic key missing). Migration applied; live suite with the mock AI: PASS (7 tests, tests/acceptance/CR003-auto-icp.test.ts) |
| T-M1-C12 | UX | Onboarding in the browser (mock mode) | Two fields; ICP page shows quotes and AI-guess labels | PASS (manual, mock mode) |
| T-M1-C13 | CR-004 | Development queue: task created, answer verified and saved, idempotent polling, rejected answer retry, failed answer audited, cross-org 404, production refusal | see `lib/server/dev-ai-queue.test.ts` | PASS (offline, 12 tests) |
| T-M1-C14 | CR-004 | Live loop on a real site (firecrawl.dev): real Firecrawl read, task, answer by Claude Code, verified, saved | ICP v1 with 2 verified quotes and 3 AI guesses | PASS (live, 2026-11-24; `tests/acceptance/CR004-live-queue.test.ts`) |
