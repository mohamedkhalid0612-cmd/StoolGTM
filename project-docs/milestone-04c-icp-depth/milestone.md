# M4c: Deeper ICP (CR-007, stage 1)

> Status: **BUILT, AUDITED, GATE PENDING** · Gate: 🟡 recommended (see `validation-report.md`). Kickoff pack: `../m4c-kickoff.md` (binding design decisions, work packages, acceptance cases).

## Goal

The ICP created from a website becomes specific and usable for qualifying and finding leads, **with only verified facts**: every value is Verified on your website (a quote found in code) or From you; anything else is Not known and shown as missing with a question. What the company sells is kept apart from who it sells to.

## Scope

**In scope**
- Optional extra information (fields, pasted text, plain-text documents), all labelled From you
- Customer type (B2B, B2C, B2B2C, other) adapting the sections
- Offering separate from customer industries; prompt `icp-v4`
- Sections: pain points, desired outcomes, buying triggers, decision roles, objections, purchasing, plus the existing criteria
- Qualification criteria built by code; confidence computed by code; missing information; validation recommendations from templates
- Draft versus complete ICP; edit any section; regenerate one section

**Out of scope**
- Offers and selection (M4d), lead discovery (M4b)
- AI hypotheses, TAM, buyer personas, PDF upload

## Requirements

| ID | Requirement | Acceptance |
|----|-------------|------------|
| FR-ICP2-1 | Optional extra business fields, labelled From you; targeted questions only for critical gaps | AC46 |
| FR-ICP2-2 | Customer type adapts the fields; no company-only fields for B2C | AC47 |
| FR-ICP2-3 | Offering separate from customer industries; scoring matches customer industries only | AC48 |
| FR-ICP2-4 | Every value is Verified on your website or From you; no AI hypotheses | AC49 |
| FR-ICP2-5 | Qualification criteria built by code | AC50 |
| FR-ICP2-6 | Confidence computed by code with its inputs; missing items and validation templates | AC51 |
| FR-ICP2-7 | Edit any section; regenerate one section; draft until complete | AC52 |

## Exit criteria (Green Gate)

- AC46 to AC52 PASS on the mock fixtures; one real run through the dev queue on a website
- A test proves no item without a found quote can carry the verified label
- Regression suites of M1 to M4 pass; safety scan clean
- Documentation and `../requirements-traceability.md` updated; `validation-report.md` completed with evidence

## Dependencies

M4 Green Gate approved (done, P-31). Decisions D-18 and D-19 (recommendations used).

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defect open; reports complete; the owner approves the Green Gate.
