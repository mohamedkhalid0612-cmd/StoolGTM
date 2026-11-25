# M4: Evidence & Scoring

> Status: **BUILT AND VERIFIED** · Gate: 🟡 PASS WITH NON-BLOCKING ISSUES (awaiting owner approval); see `validation-report.md`

## Goal

Page text becomes cited facts that code has verified, clearly separated from AI guesses, and each company is scored against the ICP criterion by criterion with explanations.

## Scope

**In scope**
- Claude extraction (structured output) with exact snippets
- Snippet-in-page check, labels, stale and conflict rules, injection flags
- Scoring MET/NOT_MET/UNKNOWN with fact IDs and explanations; `NO_EVIDENCE`
- Company detail screen: findings with badges, score card, resolution tasks

**Out of scope**
- Drafting (M5)

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| FR-PRV-1 | P0 | Every value has a label: `USER_SUPPLIED`, `VERIFIED_SOURCE`, `REGISTRY`, `AI_HYPOTHESIS`, `CONFLICTING`, `STALE` | — |
| FR-PRV-2 | P0 | `VERIFIED_SOURCE` requires URL, retrieval time and a snippet found in the fetched page text | — |
| FR-PRV-3 | P0 | Disagreeing sources → both `CONFLICTING`; criterion `UNKNOWN` until a reviewer decides | AC17, AC18 |
| FR-PRV-4 | P0 | Findings older than the freshness limit are `STALE`: visible, not citable | AC16 |
| FR-PRV-5 | P0 | Labels shown as badges; hypotheses read "AI guess, not verified" | — |
| FR-SCR-1 | P0 | One result per criterion: `MET`, `NOT_MET`, `UNKNOWN`; UNKNOWN never counted as NOT_MET | AC24 |
| FR-SCR-2 | P0 | Each result lists fact IDs and a one-sentence explanation | AC24 |
| FR-SCR-3 | P0 | Only verified/registry facts decide; user-supplied labelled "from your file"; hypotheses never change a result | — |
| FR-SCR-4 | P0 | Summary shown as counts ("3 met · 0 not met · 1 unknown") | — |
| FR-SCR-5 | P0 | Fewer than 2 usable verified facts → `NO_EVIDENCE`, no draft | AC15, AC16 |
| FR-RES-7 | P0 | Instruction-like text flagged `INJECTION_TEXT_DETECTED`; never followed | AC22 |

**User stories:** US08 (**Missing data:** no evidence), US09 (**Conflicting source claims**), US12 (Scoring explanation)

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Frontend | WS-FE | Company detail: findings, ProvenanceBadge, ScoreCard, resolution tasks for conflicts and name mismatch |
| Backend | WS-BE | `lib/domain/labels`, `scoring`; resolution routes |
| Database | WS-BE | Findings, scores; signal type column ready for P1 (FR-OUT-2) |
| Integration | WS-AI | Claude API (mock first; real when key exists) |
| Security | WS-SEC | Prompt-injection tests; data-block prompt review; no tools passed to Claude (scan) |
| QA | WS-QA | AC15–AC18, AC24; Claude mock fixtures incl. wrong snippets and hypotheses |
| AI pipeline | WS-AI | `lib/ai` client, prompts, extraction call, mock |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- AS-12 Claude key (real tests only)

## Dependencies

- M3 🟢

**Inputs:** Page markdown · **Outputs:** Labelled findings and scores

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| AC15 | US08 | **Missing data** | `NO_EVIDENCE`; no draft |
| AC16 | US08 | **Missing data** | Finding `STALE`, not citable; `NO_EVIDENCE` |
| AC17 | US09 | **Conflicting claims** | Both facts `CONFLICTING`; C2 `UNKNOWN`; neither citable until resolved |
| AC18 | US09 | **Conflicting claims** | `NEEDS_RESOLUTION`; no score or draft until a reviewer picks |
| AC24 | US12 | Scoring | C1, C3, C4 MET with fact IDs; C2 MET "from your file" and verified; summary "4 met · 0 not met · 0 unknown" |

## Exit criteria (Green Gate)

- AC15–AC18, AC24 PASS
- Snippet-not-in-page → AI_HYPOTHESIS (unit test)
- Real Claude test PASS or BLOCKED (key missing)
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- RK04, RK05, RK10

## Open questions

- Effort level confirmation after measurement

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
