# M2: Data Intake: Import, Validation, Gates & Lists: Validation Report

> Status: **RUN** on merged `main` (commit `9207230` plus the coordinator fixes), 2026-11-24.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES | 2026-11-24 | **APPROVED by the owner, 2026-11-24** ("approve M2") |

## Checklist

| Check | Result | Evidence |
|-------|--------|----------|
| Planned vs implemented identical? Differences explained | | |
| All requirements in `milestone.md` covered | | |
| Acceptance criteria pass | | |
| Required tests pass (counts: PASS / FAIL / BLOCKED / NOT RUN) | | |
| Regression suite passes | | |
| Integrations working (or BLOCKED only for missing keys) | | |
| Database behaving correctly; data integrity | | |
| Permissions and organization isolation correct | | |
| Edge cases and error states handled | | |
| Responsive layouts and accessibility (where screens exist) | | |
| Logs useful; no secrets or page text in logs | | |
| Security acceptable (safety scans) | | |
| Earlier functionality not broken | | |
| Documentation matches implementation | | |
| Technical debt introduced (logged in `issues.md`) | | |
| Risks for future milestones | | |

## Audit against the exit criteria (coordinator, 2026-11-24)

| Exit criterion | Result | Evidence |
|----------------|--------|----------|
| AC03 to AC07, AC19 to AC21, AC31 PASS | PASS | Live suites, 286 passed, 0 failed |
| AC08, and the research, draft and export halves of AC09 and AC10 | BLOCKED, not hidden | Need M3 and M5; written and skipped with the reason |
| 1,000-row import summary under 30 s | PASS | `tests/acceptance/NFR-PERF-1.test.ts` live |
| Duplicate and email constraints enforced in the database | PASS | Direct SQL in `tests/security/rls-m2.test.ts` live |
| RLS and grants for every M2 table | PASS | 18 of 18 tables with RLS; security advisor "No issues found" |
| Regression (M1 suites) | PASS | Same live run; offline 544 passed |
| Safety scan | PASS | S1 to S11, 389 files |
| Documentation and traceability | PASS | Updated in this milestone |
| No secrets, no test data left | PASS | 0 leftover `test_` organizations |

## Non-blocking issues carried forward

1. The new screens have only been exercised against mock data (axe: 0 violations in 30 runs). A manual pass in the browser against the real backend, plus a keyboard-only and screen-reader pass, is still to do.
2. AC08 and the research and draft halves of AC09 and AC10 wait for M3 and M5.
3. One integration bug (server-only writes) was found only by the live run; the contract header should say who writes each table (ERR-CO-025).
4. CI does not run the live suites or apply migrations (M1-I1).
5. Node 22, invitation email provider (D-10) and the paid AI path remain open from M1.

## Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES. No CRITICAL or HIGH defect is open. The owner approves the gate before M3 starts.

## Green Gate audit (2026-11-24, coordinator)

Each exit criterion in `milestone.md` was re-checked directly against the live database and the repository, not copied from the session reports.

| Exit criterion | Result | How checked (this audit) |
|----------------|--------|--------------------------|
| AC03 to AC07, AC19 to AC21, AC31 PASS | PASS | Fresh full live run on the migrated dev database: 25 files passed, 2 skipped; 286 tests passed, 12 skipped, 0 failed |
| 1,000-row import summary under 30 s (NFR-PERF-1) | PASS | Measured in the live run: 6,468 ms |
| Duplicate and email constraints enforced in the database (direct SQL) | PASS | My own SQL in rolled-back transactions: second company with the same domain in one organization is refused (`companies_org_id_domain_normalized_key`); same company number twice is refused (`companies_org_company_number`); email `ops@@pinecrest.example` on a contact is refused (`contacts_email_check`); the same domain in another organization is allowed; two open holds on one company are refused (`holds_one_open_per_company`); editing attestation fields and deleting an import record are refused (`42501`) |
| RLS and grants for every M2 table | PASS | RLS on 18 of 18 public tables; policies on all 8 M2 tables (client_entries 3, companies 3, contacts 2, freemail_domains 1, holds 3, import_jobs 1, import_rows 1, suppression_entries 3); `anon` has 0 privileges on any public table; security advisor "No issues found"; `freemail_domains` seeded with 50 domains |
| Regression suite (M1 suites) | PASS | Same live run (AC01, AC02, AC27, AC30, security RLS) and 544 offline tests |
| Accessibility evidence | PASS (mock data) | `evidence/fe/axe-report.json`: 30 runs, 0 violations, no horizontal scroll |
| Imported text stays data (FR-IMP-7) | PASS | No raw HTML rendering anywhere in the app code; notes render as a single text node (`PlainNotes.tsx`); CSV formula-injection rule recorded in `project-docs/security/findings.md` |
| No copied brand or claims; no secrets; no vulnerabilities | PASS | Searches found no matches; `npm audit` 0 vulnerabilities; safety scan S1 to S11 clean |
| Documentation and traceability updated | PASS | M2 requirement rows updated; the only remaining NOT RUN row is FR-IMP-3, a P1 item (Companies House) outside M2 |
| No test data left behind | PASS | 0 `test_` or `audit_tmp` organizations after the runs |

### Audit findings

1. No new defect was found. The two integration bugs from the first live run (ERR-CO-025, ERR-CO-026) are fixed and logged.
2. AC30 "view" half is now covered: the company detail route exists and AC31 asserts a cross-organization read of a company and an import returns the same generic 404 as a non-existent id. The AC30 export and approve cases stay BLOCKED until M5.
3. Still unverified, so they stay open: a manual pass of the new screens in the browser against the real backend, keyboard-only and screen-reader passes, AC08 and the research, draft and export halves of AC09, AC10 and AC19 (M3, M5).
4. No CRITICAL or HIGH defect is open.

### Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES, unchanged. Reaching 🟢 needs the manual browser, keyboard and screen-reader passes; none of them blocks M3. The owner approves the gate.
