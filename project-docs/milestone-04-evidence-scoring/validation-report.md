# M4: Evidence & Scoring: Validation Report

> Status: **RUN** on merged `main` (commit `78cfd9a` plus the evidence fixes), 2026-11-25.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES (recommended) | 2026-11-25 | Pending |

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
