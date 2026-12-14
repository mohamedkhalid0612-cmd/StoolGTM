# M5: Drafting & Human Approval: Validation Report

> Status: **DRAFT of 2026-12-14, gate not decided.** Written by the coordinator from the live runs of the same day (`evidence/m5-final-run-2026-12-14.md` and `evidence/regression-2026-12-14.md`). One exit criterion is still open (the usability check, a person timing real reviews), so no result is claimed yet.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| **Not decided.** Proposed 🟡 PASS WITH NON-BLOCKING ISSUES once the usability check (M5-I3) is done or accepted as a recorded open item by the owner. The live regression ran clean (121 files, 1,612 passed, 0 failed). 🔴 only if the usability check or a later run shows a break. | | |

## Exit criteria (`milestone.md`)

| Exit criterion | Result | Evidence |
|----------------|--------|----------|
| AC22, AC23, AC25, AC26, AC28 pass | PASS | Live, mock AI, development database, final test code: `M5-AC22` 7, `AC23` 5, `AC25` 5, `AC26` 7, `AC28` 7 (and `AC69`, the API half, 9): all passed |
| The route-level suites of the QA plan (AC61 to AC71) and the M5 halves of AC09, AC10, AC27, AC30 | PASS | 23 files, 255 passed, 0 failed, 1 skipped (opt-in `CROSS_ORG_ROUTES`) |
| Median review under 3 minutes (usability check) | **NOT RUN** | Needs a person timing real reviews (M5-I3); not simulated |
| Approval view loads in under 2 s | PASS as an estimate | Data median 1,172 ms (queue 983 ms) against the cloud development database, render median 420 ms in the practice-mode browser: estimated 1.6 s, 1.85 s at worst. Two halves measured apart, not one end-to-end measurement in the signed-in app; thin margin (M5-I9) |
| Earlier-milestone regression passes | PASS | Live, development database, mock AI, final test code: 121 files (all of `tests/security`, and `tests/acceptance` without the M5 files), **1,612 passed, 0 failed, 40 skipped** (35 CR-014 layer-2 cases that need a controllable AI or the file queue, 3 real-site suites, 2 CR-008 cases that need extra fixtures; all opt-in by design). Offline, whole repository: 4,785 passed, 0 failed, 900 skipped. `evidence/regression-2026-12-14.md` |
| Docs and `requirements-traceability.md` updated | PASS | The 15 M5 rows now carry results; `test.md`, `issues.md` (M5-I1 to M5-I12), `errors-log.md` (ERR-QA-021 to ERR-QA-027), implementation report |
| `validation-report.md` completed with evidence | This draft | The two open criteria above |
| No CRITICAL or HIGH defect open | PASS | No product defect was found by either live run. The only HIGH item (M5-I11, the missing regression) is closed. Open items are MEDIUM or LOW (M5-I3, M5-I4, M5-I9) and carried risks |
| The owner approves the Green Gate | Waits | |

## Checklist

| Check | Result | Evidence |
|-------|--------|----------|
| Planned vs implemented identical? Differences explained | PASS with differences | `implementation-report.md`: CR-014 (reader scores, advisory), `draft-v2` and `draft-v3` with Write again, the writer role being Researcher or Admin only, the Edge Function deferred to M7 (M5-I5) |
| All requirements in `milestone.md` covered | PASS | Traceability rows FR-APR-1 to 7, FR-DRF-1 to 5, FR-LOG-3, NFR-PERF-3, NFR-SEC-4 |
| Acceptance criteria pass | PASS | See above |
| Required tests pass (PASS / FAIL / BLOCKED / NOT RUN) | M5: 255 / 0 / 0; regression: 1,612 / 0 / 0; usability check not run | `test.md` |
| Regression suite passes | PASS | Live 1,612 passed, 0 failed; offline 4,785 passed, 0 failed |
| Integrations working (or BLOCKED only for missing keys) | BLOCKED, as before | The paid draft path (Claude API) has never run (no key, M4-I1 carried, M5-I4). The mock AI and the development queue ran |
| Database behaving correctly; data integrity | PASS | Migrations `20261210010000` and `20261210030000` applied earlier; guards exercised by the suites (a draft cannot start as approved, a verified finding needs a source) and by `rls-m5` (2026-12-10: 20 passed, 13 skipped) |
| Permissions and organization isolation correct | PASS | `AC30` M5 cases (28), `M5-AC68` (11), `M5-AC27` and `AC27` |
| Edge cases and error states handled | PASS | `M5-AC63` to `M5-AC66`: refused edits save nothing, older versions answer 409, double export gives one export, suppression voids drafts |
| Responsive layouts and accessibility | Partly checked | WS-FE screenshots in `evidence/fe`; not re-checked today; the manual keyboard and screen-reader pass is open (NFR-A11Y-2 and 3 carried) |
| Logs useful; no secrets or page text in logs | PASS | `M5-AC68`: no draft text in audit or validator records; the result files hold test names only |
| Security acceptable (safety scans) | PASS | Safety scan S1 to S14 and S18 to S20: 1,126 files clean; no send route (`M5-AC29`, `M5-AC67`) |
| Earlier functionality not broken | PASS | Same live regression; M1 to M4c suites all pass on the final code |
| Documentation matches implementation | PASS | One known mismatch: the PRD "Draft states" row for EDITED (ERR-FE-M5-005) |
| Technical debt introduced (logged in `issues.md`) | Logged | M5-I7 (edit narrows the evidence), M5-I8 (hold list not read), M5-I9 (thin speed margin), M5-I10 (flaky offers test) |
| Risks for future milestones | Logged | M6 performance pass (M5-I9); M7 deploys the Edge Function (M5-I5) and re-measures speed in staging |

## What the live run found

The first live run (31 failed cases and two files that stopped in setup) found **no product fault**: every failure was a test fixture or expectation that did not match the documented behaviour (ERR-QA-021 to ERR-QA-024). Two real observations about the product, neither a defect that can be reached, are logged: M5-I7 and M5-I8.

## What the regression found

Two test-side faults, no product fault (ERR-QA-026, ERR-QA-027): a test that makes about 55 requests had the default 30 s limit, and a seed in `rls-cr012` that threw was turned into a warning that silently skipped two cases. Both are fixed in test code; both files pass (33 of 33 and 10 of 10). Details: `evidence/regression-2026-12-14.md`.

## Not covered

- Any call to the paid AI or Firecrawl (mock mode only).
- A real browser reload during an approval (T-M5-06 is PARTIAL).
- The usability check and an end-to-end timing of the signed-in app.
- The 40 opt-in skips of the regression (CR-014 layer 2, real-site suites, two CR-008 fixtures): unchanged since their own milestones.

## Gate decision

Pending. Next steps: the owner's (or a Reviewer's) timed review of five or more drafts (M5-I3), or the owner accepting it as a recorded open item; then this report is finished and the owner approves or rejects the gate. M6 and M7 stay NOT STARTED until then. **Nothing is pushed.**
