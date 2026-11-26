# M4c: Deeper ICP: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Acceptance cases AC46 to AC52 are defined in `../m4c-kickoff.md`. Commands and assumptions: `tests/acceptance/README.md` (Milestone 4c section).

| ID | Test | Status |
|----|------|--------|
| T-M4c-A46 | `AC46.test.ts`: optional information, From you, injection in pasted text and documents (live, mock fixtures) | WRITTEN, NOT RUN (live, coordinator) |
| T-M4c-A47 | `AC47.test.ts`: customer type B2C and B2B, size question (live) | WRITTEN, NOT RUN (live, coordinator) |
| T-M4c-A48 | `AC48.test.ts`: offering separate from customer industries, scoring reads customer industries only (live) | WRITTEN, NOT RUN (live, coordinator) |
| T-M4c-A49 | `AC49.test.ts`: verified-only, client labels ignored, edited item becomes From you (live) | WRITTEN, NOT RUN (live, coordinator) |
| T-M4c-A50 | `AC50.test.ts`: qualification built by code (live) | WRITTEN, NOT RUN (live, coordinator) |
| T-M4c-A51 | `AC51.test.ts`: confidence formula and inputs, missing questions, validation (live) | WRITTEN, NOT RUN (live, coordinator) |
| T-M4c-A52 | `AC52.test.ts`: draft versus complete, edit, regenerate one section, research refused without a complete version (live) | WRITTEN, NOT RUN (live, coordinator) |
| T-M4c-U01 | No item without a found quote carries the verified label: `verifiedOnlyProblems` (offline helper, QA-SELF-14) plus AC49 live | Helper PASS offline; live NOT RUN |
| T-M4c-U02 | Client-sent labels are ignored on save: AC49 live (WS-SEC adds the unit-level test) | NOT RUN |
| QA-SELF-13 to 15 | `tests/support/m4c-selftest.test.ts`: contract shapes, verified-only checks, qualification, confidence formula, section shapes (offline, always runs) | PASS (17 tests) |
| T-M4c-R01 | Regression: AC01, AC02, CR003 and the M4 suites unchanged | NOT RUN (live, after the BE and AI PRs merge) |
| T-M4c-N01 | A run keeps the ICP version it started with (decision 11) | NOT COVERED by QA (mock run too fast); coordinator's real run |
