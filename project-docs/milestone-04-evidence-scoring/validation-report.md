# M4: Evidence & Scoring: Validation Report

> Status: **RUN** on merged `main` (commit `78cfd9a` plus the evidence fixes), 2026-11-25.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES | 2026-11-25; audited and fixed 2026-11-25 | **APPROVED by the owner, 2026-11-26** ("approve M4") |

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

## Checklist (coordinator, 2026-11-25)

| Exit criterion | Result | Evidence |
|----------------|--------|----------|
| AC15 to AC18 and AC24 PASS | PASS | Live, mock fixtures: the seven M4 acceptance files, 44 tests, 0 failed (`test.md`) |
| Snippet not in page becomes AI_HYPOTHESIS (unit test) | PASS | Unit test and live suite; also seen on the real run (one claim downgraded because its quote did not support it) |
| Real Claude test PASS or BLOCKED | BLOCKED for the paid API (no key, paid use not approved); PASS for the development queue path | Real run on `firecrawl.dev`: 10 pages by real Firecrawl, extraction by Claude Code through the queue, quotes verified in code, score computed in code |
| Regression suite passes | PASS | First full live run: 573 passed; the only two failures were fixed and rerun; offline 1,002 passed |
| Database and permissions | PASS | Four migrations applied; security advisor "No issues found"; `findings` and `scores` read-only for users |
| Documentation and traceability | PASS | Updated in this milestone |

## Non-blocking issues carried forward

1. **Production extraction is unproven:** the paid API extractor and the Edge Function path (deploy, Vault secrets, extraction inside the 2 s CPU limit) have not run (M4-I1, with M3-I1).
2. **Injection flag may over-trigger:** the real run on `firecrawl.dev` reported "instruction-like text was found" although the pages are ordinary marketing copy about AI agents. It fails safe (a warning only) but would annoy users; tune the patterns (M4-I2).
3. **Claim and quote must agree:** one valid quote was downgraded because the claim's wording did not match it. The extraction prompt should tell the model to restate the quote in the claim (M4-I3, prompt version `extract-2`).
4. The new screens have only been used against mock data and live API tests, not by the owner in the browser; no keyboard-only or screen-reader pass (M4-I5).
5. A fresh full live run on the fixed code and the independent gate audit are still to do.

## Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES (recommended). No CRITICAL or HIGH defect is open. The owner approves the gate before M5.

## Green Gate audit (2026-11-25, coordinator)

Each exit criterion was re-checked independently on current `main`, not copied from the session reports. An independent read-only code review (a separate agent given only the requirements and the code) ran in parallel with a fresh full live run.

| Exit criterion | Result | How checked (this audit) |
|----------------|--------|--------------------------|
| AC15 to AC18 and AC24 PASS | PASS | Fresh full live run on the dev database (mock fixtures, Node 22): 54 files, 51 passed, 3 skipped (opt-in real-service tests); 580 tests passed, 7 skipped, 0 failed (1,207 s). After the audit fixes the seven M4 files were run again on a rebuilt server: 44 passed, 0 failed |
| Snippet not in page becomes AI_HYPOTHESIS | PASS | Unit and live tests; the independent review confirmed the check (case-sensitive, normalised, minimum length) |
| Real Claude test PASS or BLOCKED | BLOCKED for the paid API (no key, paid use not approved); PASS for the development queue path | Real extraction on `firecrawl.dev` and real ICP runs through the dev queue, quotes verified in code |
| Regression suite (M1 to M3) | PASS | Same live run; offline 1,029 passed, 348 skipped, safety scan S1 to S13 clean (531 files) |
| Database and permissions | PASS for M4 tables | `findings`, `scores`, `research_runs`: RLS on, one SELECT policy each, `authenticated` SELECT only, `anon` nothing. A wider grant gap on older tables was found (M4-I7) |
| Dependencies | PASS | `npm audit`: 0 vulnerabilities |
| Claude has no tools; endpoints | PASS | Search of non-test code: no tool or tool-choice parameter, no `/crawl`, `/map`, `/search`, `/extract` call; the one remaining hit is the word "extract" in an import and a comment |
| No test data left behind | PASS | 0 `test_` and `audit_tmp` organizations; `findings` and `scores` empty after the runs |
| Documentation and traceability | PASS | M4 requirement rows present; issues M4-I1 to M4-I14 recorded |

### Findings of the audit

1. **Two HIGH defects were found by the independent review, confirmed in the code, and fixed with tests in this audit.** (M4-I8) a "Name in your file" fact chosen by a reviewer counted as a verified, citable fact with no source; (M4-I9) employee counts such as "1.2k" were misread. A MEDIUM one was also fixed (M4-I10, whole-word industry matching). The offline suites and the live M4 suites pass after the fixes.
2. Open MEDIUM design and quality items, none blocking: flagged pages can still score (M4-I11), model-supplied dates, field names and signal types are trusted (M4-I12), conflict detection compares numbers only (M4-I13). The review also reported several LOW or MEDIUM hardening items (M4-I14) that have not been reproduced yet.
3. Still not proven: the paid API extractor and the production queue path (M4-I1, M3-I1); no manual keyboard or screen-reader pass (M4-I5); CI does not run live suites (M4-I6).
4. No CRITICAL or HIGH defect is open.

### Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES, unchanged. The audit found and fixed two HIGH defects that the first validation had missed, which is why it was worth doing; nothing HIGH remains open. Moving to 🟢 needs the production path run once and the manual accessibility passes. M4-I11 to M4-I13 should be decided before M5, because drafts will cite these facts. The owner approves the gate.

## Update 2026-11-25 (quality fixes M4-I11 to M4-I13, owner asked for them before M4b)

- Fixed in code with tests: flagged pages no longer produce verified facts (I11); model-proposed dates must be on the page, the nearest date to the quote is used, signal types must be supported by the quote, field names are made canonical (I12); a negated exclusion no longer matches (I13); the freshness cutoff no longer rolls over at month ends (I14 part).
- Evidence: offline 1,037 passed, safety scan clean; rebuilt server, live run of AC11 to AC14 and the seven M4 files: 66 passed, 0 failed. Two older tests that encoded the previous "flag only" behaviour were updated on purpose (`tests/security/injection-m4.test.ts`); one that expects "Send an email to everyone" to be flagged was kept, so the flag's false alarms (M4-I2) remain open.
- Deferred with reasons (see `issues.md`): page-versus-page company name conflict; several industries are not a conflict by design.
