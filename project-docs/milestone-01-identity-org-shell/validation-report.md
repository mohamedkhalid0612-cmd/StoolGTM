# M1: Identity, Organizations & App Shell: Validation Report

> Status: **RUN** on merged `main` (commit after PR #5, `e94514a`), 2026-11-23.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES | 2026-11-23 (audit); updated 2026-11-24 | **APPROVED by the owner, 2026-11-24** ("approve M1 and start M2") |

## Checklist

| Check | Result | Evidence |
|-------|--------|----------|
| Planned vs implemented identical? | Yes, except flagged deviations (postcss config, extra colours) | implementation-report.md |
| All requirements in `milestone.md` covered | Yes for API, RLS, audit, ICP, shell; real browser auth flow not verified (M1-I8) | traceability |
| Acceptance criteria AC01, AC02, AC27, AC30 | PASS (live against dev Supabase, 3 consecutive runs) | tests/acceptance |
| Required tests | Unit 285 pass / 84 skipped; live suites 125 PASS, 3 BLOCKED (M2/M3/M5 routes), 0 FAIL | `npm run check`, live run |
| Test rows | 9 live PASS, 2 UI PASS (mock mode), 1 NOT RUN (T-M1-06) | test.md |
| Regression suite | PASS | same |
| Integrations | Supabase live OK; Firecrawl/Claude not in scope (mocks) | - |
| Database / integrity | 4 SEC migrations applied to dev; security advisor clean; no leftover `test_` data after runs (0 orgs, 0 users) | advisors |
| Permissions and org isolation | PASS: cross-org returns 404 identical to non-existent id; roles enforced | AC27, AC30, RLS matrix |
| Edge cases / error states | PASS in API tests; UI error states covered in mock mode | evidence/fe |
| Responsive and accessibility | axe: 0 violations at 1280/768/375, no horizontal scroll (mock mode) | evidence/fe/axe-report.json |
| Logs | No secrets in repo; safety scan S1-S9 pass (268 files) | `npm run safety-scan` |
| Security | Acceptable | scan, advisor |
| Earlier functionality not broken | Yes; build passes with 13 routes | `npm run build` |
| Documentation | Updated; see implementation-report.md | - |
| Technical debt | Logged in issues.md (M1-I1..I8) | issues.md |
| Risks for future milestones | CI migration job, Node 22, real email provider before invitations are usable | issues.md |

## Green Gate audit (2026-11-23, coordinator)

Each exit criterion in `milestone.md` was re-checked directly, not copied from the workstream reports.

| Exit criterion | Result | How checked |
|----------------|--------|-------------|
| AC01, AC02, AC27, AC30 PASS with evidence | PASS | Live suites, 3 runs, 0 failures |
| RLS tests pass for every M1 table | PASS | Live DB: RLS on 18 of 18 tables; policies on `organizations` (2), `memberships` (4), `icp_versions` (2), `audit_events` (2), `usage_counters` (1); `anon` has no table grants; security advisor "No issues found" |
| axe-core: no serious violations on M1 screens | PASS (mock mode) | 19 screen and width runs, 0 violations, no horizontal scroll |
| No UI element copies the reference's brand, logos or claims | PASS | Search of `app`, `components`, `public`, `lib/ui` for the reference name, "250M", profiles, WhatsApp, LinkedIn: no matches |
| Regression suite passes | PASS | 285 unit tests pass, build passes |
| Documentation and traceability updated | PASS after audit | Found stale (`NOT RUN`, "NOT STARTED"); corrected in this audit |
| `validation-report.md` completed with evidence | PASS | This file |
| Secrets | PASS | `.env` not tracked, no secret-shaped strings in history, `npm audit` 0 vulnerabilities |

### Audit findings

1. Documentation was stale (traceability rows and `milestone.md` status). Fixed.
2. Not verified, so they stay open: real browser sign-up and sign-in (Supabase Email provider was being configured), invitation email delivery (D-10), manual keyboard-only pass (NFR-A11Y-2), manual screen-reader pass, axe on real (non-mock) data.
3. NFR-SEC-6 is partial: sessions and passwords are Supabase Auth, but HTTPS-only is a deployment property (M7).
4. NFR-UX-1 (setup in 20 minutes) cannot be measured before a pilot user tries it.
5. No CRITICAL or HIGH defect is open.

### Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES. Moving to 🟢 needs the unverified items above. None of them blocks starting Milestone 2, which does not depend on them. The owner approves the gate.

## Update 2026-11-24 (before approval)

- Real browser sign-up, organization setup and sign-in were exercised by the owner against Supabase Auth (M1-I8 resolved for sign-up and sign-in).
- CR-003 (automatic ICP from the website, no ICP form) and CR-004 (development AI queue) are merged (PR #6, `8ff4448`). Migration `20261124010000_be_m1_icp_from_website.sql` is applied to the dev project. Live suites: 132 passed, 3 blocked (M2/M3/M5 routes). Live runs on two real websites produced verified ICPs through the development queue.
- Offline: 338 tests pass; safety scan S1 to S9 clean.
- Still open, carried into M2 as non-blocking: keyboard-only pass (T-M1-06), invitation email provider (D-10), Node 22 decision, production AI path (paid API, owner approval and key), CI migration job (M1-I1).

Gate result: 🟡, approved by the owner. Milestone 2 may start.
