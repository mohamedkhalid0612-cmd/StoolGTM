# M2: Data Intake: Import, Validation, Gates & Lists

> Status: **BUILT AND VERIFIED** · Gate: 🟡 PASS WITH NON-BLOCKING ISSUES (awaiting owner approval); see `validation-report.md`

## Goal

Companies enter the product only through permitted, attested imports, are normalized and validated, and are stopped by suppression, client, duplicate and hold gates before anything else happens.

## Scope

**In scope**
- CSV upload with attestation; manual entry; import summary with per-row reasons
- Normalization before validation; canonical email checks (Zod + CHECK)
- Gates: suppression (incl. subdomains), existing clients, duplicates (file + org + company number), holds (free-mail, sole trader, unknown region), possible-duplicate flag
- Suppression and client list upload; voiding drafts and cancelling runs on new suppression
- Companies list screen with status filters

**Out of scope**
- Research (M3)
- Companies House lookup (P1)
- Apollo column mapping (P1)

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| FR-IMP-1 | P0 | CSV upload with required columns `company_name`, `domain`, `country`, `source_of_record`, `collected_on`; optional `employees`, `contact_role`, `contact_email`, `notes` | AC03 |
| FR-IMP-2 | P0 | Manual entry form with the same fields and rules | — |
| FR-IMP-4 | P0 | Attestation must be ticked before upload; stored with user, time, file name | AC04 |
| FR-IMP-5 | P0 | Rows processed one by one; bad rows rejected with a reason; summary shown | AC05 |
| FR-IMP-6 | P0 | Limits: CSV only, ≤5 MB, ≤1,000 rows | — |
| FR-IMP-7 | P0 | Imported text is stored and shown as data, never used as instructions | AC23 |
| FR-REC-2 | P0 | An email is never shown as "verified"; the highest status is `UNCHECKED` | — |
| FR-REC-3 | P0 | Email format is checked by a Postgres `CHECK` constraint and by Zod `.email()` at import; domain mismatch flagged; free-mail domain puts the company on hold | AC20, AC21, AC19 |
| FR-DUP-1 | P0 | Duplicate key = normalized domain (lower-case; no scheme, `www.`, path, port, trailing dot); normalize before validating | AC07 |
| FR-DUP-2 | P0 | Duplicates checked within the file and against the organization; linked to the original | AC06 |
| FR-DUP-3 | P0 | Same UK company number = duplicate | — |
| FR-DUP-4 | P0 | Similar names with different domains flagged `POSSIBLE_DUPLICATE`, never merged automatically | — |
| FR-DUP-5 | P0 | Starting research twice returns the active run | AC08 |
| FR-SUP-1 | P0 | Admin uploads suppression (domains, emails) and existing-client lists; subdomains match | AC09 |
| FR-SUP-2 | P0 | Suppressed company: no research, draft or export | AC09 |
| FR-SUP-3 | P0 | New suppression cancels queued runs and voids un-exported drafts | AC10 |
| FR-SUP-4 | P0 | Manual holds by Reviewer/Admin; automatic holds for free-mail contact, sole-trader note, unresearched region | AC19 |
| FR-SUP-5 | P0 | Suppression entries survive retention jobs while the organization is active | — |
| NFR-PERF-1 | P0 | Import summary for a 1,000-row CSV | — |
| NFR-PRIV-1 | P0 | Company-level research; role-level, user-supplied contacts only (UK GDPR data minimization) | — |

**User stories:** US02 (As a researcher, I import a CSV), US03 (**Missing data:** required field missing), US04 (Duplicate protection), US05 (Suppression), US10 (**Invalid contact**)

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Frontend | WS-FE | Import page + attestation, import summary, companies list, lists page, holds view |
| Backend | WS-BE | `lib/domain/normalize`, `gates`; `/api/imports`, `/api/companies`, `/api/lists/*`, `/api/holds` |
| Database | WS-BE | Companies, contacts, import jobs/rows, suppression, clients, holds, `freemail_domains`; unique indexes; email CHECK |
| Integration | WS-AI | None |
| Security | WS-SEC | RLS for M2 tables; audit for imports, attestations, holds |
| QA | WS-QA | AC03–AC10, AC19–AC21, AC31; CSV fixtures (encoding, quotes, 1,000 rows, malformed) |
| AI pipeline | WS-AI | Continue library work ahead of M3 |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- AS-14 synthetic data

## Dependencies

- M1 🟢

**Inputs:** Contracts, Synthetic S01–S17 · **Outputs:** Clean, gated company records

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| AC03 | US02 | Import | Import S01–S17: 11 accepted (incl. S03, which later fails research as `UNREACHABLE`), 1 invalid (S02), 2 duplicates (S05, S06), 1 suppressed (S11), 1 existing client (S07), 1 held (S13) |
| AC04 | US02 | Import | Upload disabled; API call without attestation → 400 |
| AC05 | US03 | **Missing data** | Row `REJECTED_INVALID` ("domain missing"); other rows import |
| AC06 | US04 | Duplicates | S05 not created; linked to S04 |
| AC07 | US04 | Duplicates | Normalized to `harborsupply.example`; `DUPLICATE` |
| AC08 | US04 | Duplicates | Second request returns the active run; one run only |
| AC09 | US05 | Suppression | `SUPPRESSED` at gate; 0 pages fetched; Draft and Export hidden; API attempts → 409 |
| AC10 | US05 | Suppression | Draft voided; queued runs cancelled |
| AC19 | US10 | **Invalid contact** | `ON_HOLD` (`PERSONAL_DATA_RISK`); no research until released |
| AC20 | US10 | **Invalid contact** | Email `INVALID_SYNTAX`, not stored as a contact; company imports |
| AC21 | US10 | **Invalid contact** | Contact flagged `DOMAIN_MISMATCH`; never labelled verified |
| AC31 | US14 | **Unauthorized org access** | A **new** Org B record is created; Org A's record, findings and suppression list are not visible or affected |

## Exit criteria (Green Gate)

- AC03–AC10, AC19–AC21, AC31 PASS
- 1,000-row import summary < 30 s (NFR-PERF-1)
- Duplicate and email constraints enforced in the database (tested by direct SQL)
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- CSV variety (RK26)
- Duplicates slip (RK09)

## Open questions

- None blocking

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
