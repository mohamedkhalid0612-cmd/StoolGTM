# M5: Drafting & Human Approval

> Status: **STARTED 2026-12-10** · Gate: M4 🟡 approved (26 Nov); F5 and F8 approved (P-41). Kickoff pack: `../m5-kickoff.md` (binding design decisions and work packages). Contracts: `lib/contracts/draft.ts` on `coord/m5-contracts`.

## Goal

A validated draft whose every claim cites a fact reaches a Reviewer, who approves, edits or rejects it beside its evidence and then copies or exports it; nothing is sent by the product.

## Scope

**In scope**
- `write-draft` Edge Function; validator (6 rules); one regeneration then NEEDS_RESOLUTION
- Approval queue and approval view (sentence beside source), edit → re-validate, reject with reason, revoke
- Germany consent gate
- Copy for email, copy for LinkedIn, CSV export

**Out of scope**
- Send-after-approval (P1, F1)
- Persona scoring (P2)

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| FR-DRF-1 | P0 | Draft allowed only when `RESEARCHED` and no hold | — |
| FR-DRF-2 | P0 | Draft is a list of segments; each prospect statement cites ≥1 citable fact ID | — |
| FR-DRF-3 | P0 | Validator: (1) statements cite verified/registry facts; (2) no stale/conflicting facts; (3) numbers, dates, names match snippets; (4) hypotheses only as questions; (5) no "verified" emails; (6) no unsupported claims about the sender | AC25 |
| FR-DRF-4 | P0 | Failure → one regeneration; second failure → `NEEDS_RESOLUTION` | AC25 |
| FR-DRF-5 | P0 | Footer reminds the sender of legal duties (identity, postal address, opt-out) | — |
| FR-APR-1 | P0 | States `DRAFT_READY` → `APPROVED` / `REJECTED`; edits create a re-validated version | — |
| FR-APR-2 | P0 | Only the Reviewer role approves; self-approval only with that role, logged | AC27 |
| FR-APR-3 | P0 | Approval view shows each sentence beside source, date and snippet, plus warnings | — |
| FR-APR-4 | P0 | No bulk approve, no auto-approve | — |
| FR-APR-5 | P0 | German records: Approve disabled until prior consent is confirmed | AC28 |
| FR-APR-6 | P0 | Export (CSV) and copy (email and LinkedIn formats) only for `APPROVED` drafts; logged | AC26 |
| FR-APR-7 | P0 | Approval revocable until export | — |
| FR-LOG-3 | P0 | Approval records reviewer, time, version and cited fact IDs | AC26 |
| NFR-PERF-3 | P0 | Approval view load | — |
| NFR-SEC-4 | P0 | Exports contain only the organization's approved drafts | — |

**User stories:** US11 (**Prompt injection**), US12 (Scoring explanation), US13 (Human approval)

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Frontend | WS-FE | Approval queue, approval view, keyboard shortcuts, copy/export buttons, consent dialog |
| Backend | WS-BE | `lib/domain/validator`, `states`; draft, approve, reject, revoke, export routes |
| Database | WS-BE | Drafts with versions and segments |
| Integration | WS-AI | Claude drafting (mock first) |
| Security | WS-SEC | No bulk-approve route; role checks; export contains own org only |
| QA | WS-QA | AC22, AC23, AC25, AC26, AC28; e2e approval flow; double-click export |
| AI pipeline | WS-AI | `write-draft` function, drafting prompt |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- None

## Dependencies

- M4 🟢
- F5, F8 provisional

**Inputs:** Citable facts · **Outputs:** Approved, exported drafts with audit trail

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| AC22 | US11 | **Prompt injection** | Warning badge; draft cites only verified facts; the agent has no send capability and the text cannot trigger one |
| AC23 | US11 | **Prompt injection** | Shown as plain text; draft state unchanged; agent cannot approve (P7) |
| AC25 | US12 | Drafts | Validator fails twice → `NEEDS_RESOLUTION`; never shown as ready |
| AC26 | US13 | Approval | Reviewer approves → `APPROVED`; export creates a CSV with only this organization's approved drafts |
| AC28 | US13 | Approval | Approve disabled until the consent box is ticked |

## Exit criteria (Green Gate)

- AC22, AC23, AC25, AC26, AC28 PASS
- Median review < 3 minutes in a usability check (NFR target; recorded)
- Approval view load < 2 s
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- RK12, RK23, RK08

## Open questions

- F5 Germany, F8 self-approval

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
