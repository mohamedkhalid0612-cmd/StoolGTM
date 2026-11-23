# M7: Staging Release & Alpha Readiness

> Status: **NOT STARTED** · Gate: waits for M6 🟢

## Goal

Deploy the MVP to staging, prove the worked example end to end with real services where keys exist, and hand over runbooks so the internal alpha can begin.

## Scope

**In scope**
- Supabase staging project (region per D-14); Hugging Face Space deployment (AN-09)
- Secrets configured; smoke tests; backups and restore test
- End-to-end worked example (PRD §4.3) on staging
- Full acceptance run; Day 10 report; alpha handover

**Out of scope**
- Pilot with customers (after MS6 go/no-go)

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| NFR-REL-1 | P0 | Pilot availability target 99% during business hours (best effort on free tiers) | — |
| NFR-REL-4 | P0 | Daily Supabase backups (platform feature; confirm plan) and a tested restore | — |
| NFR-UX-3 | P0 | Reviewer satisfaction ≥ 4 of 5 in the pilot survey | — |

**User stories:** None

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Frontend | WS-FE | Production build checks; final UI review against design direction |
| Backend | WS-BE | Environment configuration; health check route |
| Database | WS-BE | Staging migrations; backup + restore test |
| Integration | WS-AI | Real Firecrawl and Claude calls on staging |
| Security | WS-SEC | Staging secrets review; final safety scan; RLS verification on staging |
| QA | WS-QA | Full P0 acceptance run on staging; smoke suite; e2e worked example |
| AI pipeline | WS-AI | Real-key verification of research and drafting |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- AS-10, AS-11, AS-12, AS-13

## Dependencies

- M6 🟢
- D-02, D-04, D-14, AN-09

**Inputs:** Release candidate · **Outputs:** Staging URL, alpha handover

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| — | — | — | No PRD acceptance cases; see exit criteria |

## Exit criteria (Green Gate)

- All P0 acceptance cases PASS (on staging where keys exist)
- Worked example demonstrated
- Restore test passes
- Validation report 🟢 or 🟡
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- RK18, keys late

## Open questions

- AN-09 Space/account
- D-14 region

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
