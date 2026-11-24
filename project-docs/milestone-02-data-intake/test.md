# M2: Data Intake: Import, Validation, Gates & Lists: Test Plan

> Format and statuses: `../testing-strategy.md`. A test is PASS only with linked evidence. Tests needing missing credentials are BLOCKED (mock versions must still run).

## Coverage by test type

| Type | Covered here by |
|------|-----------------|
| Acceptance | `T-M2-Axx` rows (PRD acceptance cases) |
| Unit / component | Next to the code in each workstream's folder; summarized in `validation-report.md` |
| Negative, boundary, permission | Rows below marked with the requirement they protect |
| Integration failure, retry, timeout | Rows marked FORECAST where relevant |
| Regression | Full suite of all earlier milestones, run at the Green Gate |
| Accessibility / responsive | Rows below where screens exist; axe-core in CI |
| Forecast scenarios | Rows marked FORECAST (see `../testing-strategy.md` §4) |

## Tests

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M2-A01 | AC03 | Import (US02) | X8; attestation ticked | Run the AC03 acceptance suite | Import S01–S17: 11 accepted (incl. S03, which later fails research as `UNREACHABLE`), 1 invalid (S02), 2 duplicates (S05, S06), 1 suppressed (S11), 1 existing client (S07), 1 held (S13) | — | NOT RUN | — | Log: `IMPORT_COMPLETED` with counts |
| T-M2-A02 | AC04 | Import (US02) | Attestation not ticked | Run the AC04 acceptance suite | Upload disabled; API call without attestation → 400 | — | NOT RUN | — | Log: `IMPORT_REFUSED_NO_ATTESTATION` |
| T-M2-A03 | AC05 | **Missing data** (US03) | X1 | Run the AC05 acceptance suite | Row `REJECTED_INVALID` ("domain missing"); other rows import | — | NOT RUN | — | Log: `IMPORT_ROW_REJECTED` |
| T-M2-A04 | AC06 | Duplicates (US04) | S04 + S05 in one file | Run the AC06 acceptance suite | S05 not created; linked to S04 | — | NOT RUN | — | Log: `DUPLICATE_DETECTED` |
| T-M2-A05 | AC07 | Duplicates (US04) | S06 vs workspace `harborsupply.example` | Run the AC07 acceptance suite | Normalized to `harborsupply.example`; `DUPLICATE` | — | NOT RUN | — | Log: `DUPLICATE_DETECTED` |
| T-M2-A06 | AC08 | Duplicates (US04) | Start research on S01 twice while the first run is active | Run the AC08 acceptance suite | Second request returns the active run; one run only | — | NOT RUN | — | Log: `RUN_ALREADY_ACTIVE` |
| T-M2-A07 | AC09 | Suppression (US05) | S11 `shop.marigold.example` | Run the AC09 acceptance suite | `SUPPRESSED` at gate; 0 pages fetched; Draft and Export hidden; API attempts → 409 | — | NOT RUN | — | Log: `SUPPRESSED_BLOCKED` |
| T-M2-A08 | AC10 | Suppression (US05) | S01 has an un-exported draft; admin adds `northwind.example` to suppression | Run the AC10 acceptance suite | Draft voided; queued runs cancelled | — | NOT RUN | — | Log: `SUPPRESSION_ADDED`, `DRAFT_VOIDED` |
| T-M2-A09 | AC19 | **Invalid contact** (US10) | S13 free-mail sole trader | Run the AC19 acceptance suite | `ON_HOLD` (`PERSONAL_DATA_RISK`); no research until released | — | NOT RUN | — | Log: `PERSONAL_DATA_FLAG` |
| T-M2-A10 | AC20 | **Invalid contact** (US10) | X2 bad syntax | Run the AC20 acceptance suite | Email `INVALID_SYNTAX`, not stored as a contact; company imports | — | NOT RUN | — | Log: `CONTACT_INVALID` |
| T-M2-A11 | AC21 | **Invalid contact** (US10) | X3 domain mismatch | Run the AC21 acceptance suite | Contact flagged `DOMAIN_MISMATCH`; never labelled verified | — | NOT RUN | — | Log: `CONTACT_DOMAIN_MISMATCH` |
| T-M2-A12 | AC31 | **Unauthorized org access** (US14) | X6: U_B uploads a CSV containing `northwind.example` | Run the AC31 acceptance suite | A **new** Org B record is created; Org A's record, findings and suppression list are not visible or affected | — | NOT RUN | — | Log: `IMPORT_COMPLETED` (Org B only) |
| T-M2-01 | FR-IMP-6 | File limits | — | Upload 6 MB file; upload .xlsx | Refused with clear messages | — | NOT RUN | — | |
| T-M2-02 | FR-DUP-1 | Normalization variants | — | Import `HTTPS://WWW.Northwind.Example/about/` | Normalizes to `northwind.example` | — | NOT RUN | — | |
| T-M2-03 | FR-DUP-4 | Possible duplicate not merged | Bluefin Freight Ltd exists | Import Bluefin Freight Group, other domain | Flagged `POSSIBLE_DUPLICATE`, not merged | — | NOT RUN | — | |
| T-M2-04 | FR-SUP-5 | Suppression survives retention jobs | Suppression entries | Run retention job | Entries remain | — | NOT RUN | — | |
| T-M2-05 | FR-REC-3 | DB rejects bad email directly | — | Insert bad email via SQL | CHECK violation | — | NOT RUN | — | |
| T-M2-06 | FORECAST | Repeated import of the same file | File imported once | Import again | All rows DUPLICATE; nothing new created | — | NOT RUN | — | |
| T-M2-07 | FORECAST | Malformed CSV | — | Upload CSV with unbalanced quotes and BOM | Bad rows rejected with reasons; good rows import | — | NOT RUN | — | |

## Results (coordinator, 2026-11-24)

Live suites against the Supabase dev project (four M2 migrations applied, security advisor clean), app as a production build, `vitest run tests/security tests/acceptance --no-file-parallelism`: **25 files passed, 2 skipped; 286 tests passed, 12 skipped; 0 failed.** Offline: 544 passed, 197 skipped. No test data left behind (0 `test_` organizations).

| Case | Result |
|------|--------|
| AC03 import S01 to S17 (11 / 1 / 2 / 1 / 1 / 1) | PASS (live) |
| AC04 no attestation is 400; control accepted | PASS (live) |
| AC05 missing domain rejected, other rows import | PASS (live) |
| AC06, AC07 duplicates in the file and in the workspace; domain normalization | PASS (live) |
| AC08 research started twice returns the active run | BLOCKED (needs M3) |
| AC09 suppressed at the gate, subdomain match; research, draft, export halves | PASS (gate); BLOCKED (M3, M5 halves) |
| AC10 new suppression of an existing company; cancel runs and void drafts halves | PASS (company moves to SUPPRESSED); BLOCKED (M3, M5 halves) |
| AC19 to AC21 holds and email rules | PASS (live) |
| AC31 Org B record is separate; Org A untouched | PASS (live) |
| NFR-PERF-1 1,000-row import under 30 s | PASS (live) |
| Duplicate indexes and email CHECK by direct SQL; RLS and grants for every M2 table | PASS (live, `tests/security/rls-m2.test.ts`) |
| CSV edge cases (BOM, quotes, 1,001 rows, over 5 MB, formula cells) | PASS (live) |
