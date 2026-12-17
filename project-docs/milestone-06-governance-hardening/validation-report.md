# M6: Governance & Hardening: Validation Report

> Status: **IN PROGRESS** (written 2026-12-17 night by the coordinator). The build and live tests are done; the independent review and the older-milestone regression were still running when this was written. Update the two PENDING rows, then decide the gate. The owner has not approved the gate.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| PENDING (expected 🟡 PASS WITH NON-BLOCKING ISSUES if the review and regression are clean) | | |

## Checklist

| Check | Result | Evidence |
|-------|--------|----------|
| Planned vs implemented identical? Differences explained | PARTIAL | Built: caps and usage, audit log, cancellation with one read-only guard, erase and retention, screens, scan rules S29 to S32, runbooks. NOT built: AI cost metrics per run in the run log; audit-log 24-month deletion (P1, table is append-only); a manual accessibility pass. Additions: companion pairing is refused for a cancelled organization (found by the live run). |
| All requirements in `milestone.md` covered | PARTIAL | See `requirements-traceability.md`: FR-CAP-1..3, FR-CAP-5, FR-LOG-1/4/5, AC32, AC34 PASS live; NFR-PRIV-2, NFR-PRIV-6, NFR-UX-2 PARTIAL; NFR-PRIV-3, NFR-PRIV-5 are documents only (market-rules checklist, not legally reviewed). |
| Acceptance criteria pass | PASS for AC32 and AC34 (live), AC29 (no send path; scans). AC35 (send after approval) not part of this build: sending stays off. |
| Required tests pass (counts) | Live 2026-12-17 on the rebuilt servers: M6-caps 9/9, M6-audit 7/7, M6-cancel 12/12, M6-privacy 7/7, rls-m6-live 9/9, CR018-F501 7 passed + 1 skipped by design. Offline: tsc clean, safety scan S1 to S32 passed, vitest 9,545 passed (one cancel test failed once in the full parallel run and passes alone, 21/21). |
| Regression suite passes | PENDING | 41 earlier live files run one at a time (`stageA`); result to be added. Autopilot/CR-015/CR-016 live files were green earlier the same day (F101 22, F102 20+1, F201 23, F301 15, F401 17, rls-cr018-f24-live 52, rls-cr018-live 19, CR015-B01 12, CR016-E03 23). |
| Integrations working | N/A | No new integration. |
| Database behaving correctly; data integrity | PASS | Migrations 20261218020000 and 20261218030000 applied by the owner's yes, read back; rls-m6-live 9/9 (check constraint, no user write to the cancellation dates, audit append-only, delete grant). |
| Permissions and organization isolation correct | PASS | Admin-only audit, cancel and erase tested live; another organization unaffected. Independent review 2026-12-17: no high finding; 4 medium and several low in `issues.md` (R1 to R4). |
| Edge cases and error states handled | PARTIAL | Cancelling twice, undo too late, caps at 79/80/100%, a refused read counted as none are tested. Cancel/undo racing a deletion in progress is not tested. |
| Responsive layouts and accessibility | PARTIAL | Markup assertions only (36 UI tests); no axe or browser pass; contrast not measured; the cap banner refreshes only on page change. |
| Logs useful; no secrets or page text in logs | PASS (tests) | Scan S31, M6 tests check audit rows and log lines for personal words. |
| Security acceptable (safety scans) | PASS | Scan S1 to S32 passed (1,676 files). Independent review done: no high finding; S29a strengthened after it. |
| Earlier functionality not broken | PENDING | Regression above. Three existing tests were changed on purpose (import over 1,000 rows and the research cap now answer 409 `CAP_REACHED`). |
| Documentation matches implementation | PASS | Runbooks in `project-docs/runbooks/`, handoff file `project-docs/HANDOFF-remaining-tasks.md`. |
| Technical debt introduced (logged in `issues.md`) | Yes | `issues.md` M6-I01 to I15. |
| Risks for future milestones | | Deploying (M7) without a reviewed processor register or legal view of the market checklist; the cancel read-only guard is a new cross-cutting rule every new write route must follow (scan S29 enforces it). |

## Owner decisions open
Erase requests while an organization is cancelled (currently refused); copying a draft while read-only (currently refused); draft edits not counted against the cap; Autopilot now uses the organization's own draft cap; processor terms and market checklist need review.
