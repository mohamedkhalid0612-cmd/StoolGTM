# M4d: Offers and selection (CR-007, stage 2)

> Status: **STARTED 2026-11-26** · Gate: not run. Kickoff pack: `../m4d-kickoff.md` (binding design decisions, work packages, acceptance cases).

## Goal

After the ICP is reviewed, the platform drafts exactly three offers for the customers it describes (two no-brainer offers and one regular offer); the user compares, edits, regenerates, selects one and confirms. Lead discovery (M4b) stays blocked until an offer is selected for the current ICP version. Guarantee safety is enforced in code.

## Requirements

| ID | Requirement | Acceptance |
|----|-------------|------------|
| FR-OFR-1 | Exactly three offers from the verified ICP; no invented numbers, prices or results | AC53, AC55 |
| FR-OFR-2 | Guarantee safety in code; every risk reversal requires approval, has the fixed label and conditions | AC54 |
| FR-OFR-3 | Comparison cards with badges; view, edit (saved with the Save changes button), regenerate one or all, copy | AC56 |
| FR-OFR-4 | Select one offer with a confirmation; stored per ICP version; discovery blocked until chosen | AC57, AC58 |
| FR-OFR-5 | Selected offer and qualification criteria passed to discovery and drafting; cross-organization = 404 | AC59, AC60 |

## Exit criteria (Green Gate)

- AC53 to AC60 PASS on the mock fixtures; one real run on the owner's ICP through the dev queue
- Tests prove no unsafe guarantee reaches a saved offer, from the AI or from a user edit
- Regression suites M1 to M4c pass; safety scan clean
- Documentation and traceability updated; `validation-report.md` completed with evidence

## Dependencies

M4c Green Gate approved (done, P-32).
