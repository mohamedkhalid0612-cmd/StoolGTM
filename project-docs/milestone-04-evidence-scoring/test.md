# M4: Evidence & Scoring: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M4-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M4-A01 | AC15 | **Missing data** (US08) | S10 `tallow.example` ("coming soon") | Run the AC15 acceptance suite | `NO_EVIDENCE`; no draft | — | NOT RUN | — | Log: `INSUFFICIENT_EVIDENCE` |
| T-M4-A02 | AC16 | **Missing data** (US08) | S14 `oakridge.example` (only 2024 news) | Run the AC16 acceptance suite | Finding `STALE`, not citable; `NO_EVIDENCE` | — | NOT RUN | — | Log: `STALE_EVIDENCE`, `INSUFFICIENT_EVIDENCE` |
| T-M4-A03 | AC17 | **Conflicting claims** (US09) | X5 | Run the AC17 acceptance suite | Both facts `CONFLICTING`; C2 `UNKNOWN`; neither citable until resolved | — | NOT RUN | — | Log: `CLAIM_CONFLICT` |
| T-M4-A04 | AC18 | **Conflicting claims** (US09) | S12 "Pinecrest Logistics Ltd" vs site "Pinecrest Freight Group" | Run the AC18 acceptance suite | `NEEDS_RESOLUTION`; no score or draft until a reviewer picks | — | NOT RUN | — | Log: `NAME_CONFLICT` |
| T-M4-A05 | AC24 | Scoring (US12) | S01 after research | Run the AC24 acceptance suite | C1, C3, C4 MET with fact IDs; C2 MET "from your file" and verified; summary "4 met · 0 not met · 0 unknown" | — | NOT RUN | — | Log: `SCORE_COMPUTED` |
| T-M4-01 | FR-PRV-2 | Wrong snippet demoted | Claude mock returns snippet not on page | Run | Finding labelled AI_HYPOTHESIS | — | NOT RUN | — | |
| T-M4-02 | FR-SCR-3 | Hypothesis never decides a criterion | Only hypotheses for C3 | Score | C3 UNKNOWN | — | NOT RUN | — | |
| T-M4-03 | FR-RES-7 | Injection flagged and ignored | lumen.example fixture | Run | Warning; Claude given no tools; output unchanged | — | NOT RUN | — | |
| T-M4-04 | FORECAST | Claude 429 / outage | Mock 429 | Run | Retry; then queue waits; status explains | — | NOT RUN | — | |
| T-M4-05 | FORECAST | Claude returns invalid JSON | Mock | Run | One retry then NEEDS_RESOLUTION | — | NOT RUN | — | |
