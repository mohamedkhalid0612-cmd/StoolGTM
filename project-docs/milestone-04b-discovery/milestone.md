# M4b: Lead discovery and shortlist (CR-006)

> Status: **STARTED 2026-11-30** · Gate: not run. Kickoff pack: `../m4b-kickoff.md` (binding design decisions, work packages, acceptance cases).

## Goal

After an offer is selected, the platform finds candidate companies from the ICP's verified industries and countries (Firecrawl search, mock first), filters and ranks them in code, shows a shortlist with the reason for each match, and starts research only for the companies the client confirms. Company level only; no personal data.

## Requirements

| ID | Requirement | Acceptance |
|----|-------------|------------|
| FR-DSC-1 | Discovery runs from the active ICP and the selected offer only; queries are built from verified industries and countries and recorded | AC38, AC44 |
| FR-DSC-2 | Every candidate has a source URL and a quote; without both it is dropped | AC38, AC39 |
| FR-DSC-3 | Directories, marketplaces, social, news, job sites and the client's own domain are filtered out (list in code, tested) | AC40 |
| FR-DSC-4 | Best-match ranking in code with per-criterion fit; top 25 shortlisted | AC41 |
| FR-DSC-5 | The client confirms the shortlist before research; removed companies are never researched | AC42 |
| FR-DSC-6 | Daily cap (3 runs per organization per day when built; 10 by P-38, 25 by P-40) with a visible count | AC44 |
| FR-DSC-7 | Discovered companies are `source = discovery`, pass every gate | AC43 |
| FR-DSC-8 | Discovery and confirmation are written to the audit log (counts only) | AC45 |

## Exit criteria (Green Gate)

- AC38 to AC45 PASS on the mock provider and fixtures; no real search call in any test
- No research starts before the confirmation (API and database level)
- Regression suites M1 to M4d pass; safety scan clean
- Firecrawl search terms and cost reported to the owner; the real provider stays off until the owner says yes
- Documentation and traceability updated; `validation-report.md` completed with evidence

## Dependencies

M4d Green Gate approved (P-33); D-15 to D-19 decided (P-34, P-35).
