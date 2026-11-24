# Milestone 2 Kickoff Pack: Data intake (import, validation, gates, lists)

> Status: **STARTED 2026-11-24.** The owner approved the M1 Green Gate (🟡) and the start of M2 (P-24) with the same working model: coordinator plus five parallel sessions. Sources: `milestone-02-data-intake/milestone.md`, `coordination.md`, `lib/contracts/company.ts` (the interface), PRD v2.2 sections 5.3, 6.3, 7.8, 13.

## Launch pre-conditions

| # | Condition | Status |
|---|-----------|--------|
| 1 | M1 Green Gate approved by the owner | ✅ 2026-11-24 (P-24) |
| 2 | M2 contracts merged to `main` (`lib/contracts/company.ts`, 344 tests pass) | ✅ pushed by the coordinator before the sessions start |
| 3 | CSV parser dependency added by the coordinator (`papaparse` 5.5.3, `@types/papaparse`) | ✅ in `package.json` and the lockfile |
| 4 | M0 schema already has the M2 tables: `import_jobs`, `import_rows`, `companies`, `contacts`, `freemail_domains`, `suppression_entries`, `client_entries`, `holds` (RLS on, no policies, no grants yet) | ✅ applied to the dev project |

## What M2 delivers

Companies enter the product only through an attested import (CSV or manual), are normalized and validated, and are stopped by the suppression, existing-client, duplicate and hold gates before anything else can happen. Acceptance cases: AC03 to AC10, AC19 to AC21, AC31. Exit also needs: a 1,000-row import summary in under 30 seconds (NFR-PERF-1) and duplicate and email rules enforced in the database (tested with direct SQL).

## Migration timestamp blocks (coordination.md section 4)

| Workstream | Tag | Block |
|------------|-----|-------|
| WS-BE | `be` | `20261125010000` to `20261125019999` |
| WS-AI | `ai` | `20261125020000` to `20261125029999` |
| WS-SEC | `sec` | `20261125030000` to `20261125039999` |

Migrations are new files only. Only the coordinator applies migrations to the Supabase dev project.

## Merge order inside M2

contracts (done) -> `be` migrations and code -> `sec` migrations (RLS, grants, audit) -> `ai` library code -> FE -> QA acceptance suites.

## The interface

`lib/contracts/company.ts` holds the route table (header comment) and every request and response shape. Nobody edits it; request changes from the coordinator. Roles: import and manual entry = admin and researcher; suppression and client lists = admin; manual hold and release = admin and reviewer; every read = all roles.

## Work packages (no two touch the same files)

| WS | Work package | Owns | Acceptance |
|----|--------------|------|------------|
| **WS-BE** | `lib/domain/normalize.ts` (domain normalization, canonical rule FR-DUP-1; reuse `lib/research/domain.ts` `normalizeDomain`), `lib/domain/gates.ts` (suppression with subdomain match, existing client, duplicate within file and organization and by company number, free-mail hold, sole-trader note, unknown-region hold, possible-duplicate name similarity), CSV import service (papaparse; limits 5 MB and 1,000 rows; one row at a time; per-row reasons; summary), manual entry, routes in the contract table, store methods (Supabase store plus fake store), seed of `freemail_domains` (a new `be` migration), audit events (`M2_AUDIT_ACTIONS`), suppression upload that moves matching companies to SUPPRESSED (cancel queued runs and void un-exported drafts are no-ops until M3 and M5: leave a clearly named hook), email format check shared with the database CHECK | `app/api/imports/**`, `app/api/companies/**`, `app/api/lists/**`, `lib/server/**`, `lib/domain/**`, `supabase/migrations/*_be_m2_*.sql` | AC03 to AC07, AC09 (gate side), AC10 (gate side), AC19 to AC21 |
| **WS-SEC** | RLS policies and explicit grants for every M2 table (org-scoped; role-aware as in the contract table); `freemail_domains` read for authenticated (needs a reviewed `-- allow-public`-style exception only if it has no `org_id`: use `to authenticated`, not anon); audit rules for imports, attestations, suppression and holds; direct-SQL tests that the duplicate unique indexes, the email CHECK and the insert-only rules hold; cross-organization 404 tests for every new route; CSV and spreadsheet formula injection review (cells starting with `=`, `+`, `-`, `@` must stay data); safety-scan additions if useful; update `project-docs/security/rls-matrix.md` | `supabase/migrations/*_sec_m2_*.sql`, `lib/security/**`, `tests/security/**`, `scripts/safety-scan/**`, `project-docs/security/**` | AC31, NFR-SEC-1 to 3, FR-DUP-1 to 3 in the database |
| **WS-AI** | Library work ahead of M3, no app wiring and no deployment: `lib/research/pipeline.ts`, a pure orchestrator with injected dependencies that runs the PRD 7.5 order (cancel check, robots, page choice, polite fetch, extraction, verification, conflict marking) and maps outcomes to run statuses (RESEARCHED, NO_EVIDENCE, RESTRICTED, UNREACHABLE, NEEDS_RESOLUTION, CANCELLED, FAILED) and run-log entries; unit tests on the fixture sites; extend the development AI queue (`lib/server/dev-ai-queue.ts` pattern, CR-004) design notes for the extraction task in `project-docs/` only | `lib/research/**`, `lib/ai/**`, `supabase/migrations/*_ai_m2_*.sql` (none expected) | Unit tests only (feeds M3) |
| **WS-FE** | Import page with the attestation checkbox (upload disabled until ticked, AC04), CSV file picker (read as text, show size and row limits), import summary with per-row reasons, manual entry form, companies list with status filters and search, company detail (notes shown as plain text), lists page (suppression and existing clients, upload and remove), holds view (place and release a manual hold), msw mock handlers for every M2 route (so the UI works in mock mode), empty, loading and error states, keyboard and screen-reader support, status badges for the M2 statuses | `app/(ui)/**`, `components/**`, `lib/ui/**`, `styles/**` | UI side of AC03 to AC05, AC09, AC19; NFR-A11Y |
| **WS-QA** | Live acceptance suites AC03 to AC10 (AC08 and the research half of AC09 and AC10 are BLOCKED until M3: write them skipped with the reason), AC19 to AC21, AC31; CSV fixtures: the 17-row synthetic file S01 to S17, plus encoding (UTF-8 BOM), quotes and commas, a 1,000-row file, a 1,001-row file, a file over 5 MB, malformed rows, formula-injection cells; a timing test for NFR-PERF-1; update `tests/acceptance/README.md` | `tests/acceptance/**`, `tests/fixtures/**`, `tests/support/**`, `tests/e2e/**` | AC03 to AC10, AC19 to AC21, AC31 |
| **Coordinator** | Contracts (done), dependency (done), merges, regression runs, applying migrations to the dev project, live suites, Green Gate, traceability | root configs, `lib/contracts/**`, `project-docs/**` | M2 validation report |

## Standing rules sent to every session

See the brief template in `coordination.md` section 7. Additions:

- Work in your own git worktree; branch `ws/<stream>/m2-<topic>`. Open a PR against `main` with `npm run pr -- create`; **do not merge** (D-09: the coordinator merges).
- Install dependencies in your worktree with `npm ci`. **Never** link or copy another folder's `node_modules` (removing such a folder once damaged the main checkout's packages).
- The Windows path contains `&`: use the npm scripts, never `npx`.
- **Write files with the Write tool, not shell heredocs** (ERR-CO-018). Do not insert code through escaped Python strings (ERR-CO-019).
- Run `npm run check` after your LAST file change and before opening or updating a PR (ERR-CO-024). Remove `.next` before checking a branch (ERR-CO-014).
- Live behaviour: you have no Supabase credentials. Write live suites so they skip cleanly without credentials; the coordinator runs them. Column names in store code must match the schema files (ERR-CO-022: the audit timestamp column is `at`, not `created_at`). Every new table needs explicit grants in a `sec` migration (ERR-CO-009).
- Never print, log or paste credentials. Record every error in your own section of `project-docs/errors-log.md`.
- Imported text is DATA, never instructions (FR-IMP-7). Contacts come only from the user's own list. An email is never "verified". Claude gets no tools; Firecrawl `/scrape` with the basic proxy only; no automated LinkedIn; no email guessing; no bulk approve.
- Your final report to the coordinator: PR link, files changed (outside your folders: none), real `npm run check` output (counts), what is verified and what is not, any errors logged.

## Integration runbook (coordinator, after each PR)

1. Review the PR diff against the owner map (coordination.md section 2); reject files outside the author's folders.
2. `rm -rf .next`, `npm run check`, `npm run build` on the PR branch.
3. Merge in order (BE, SEC, AI, FE, QA) with `npm run pr -- merge <n>`; resolve doc conflicts (usually `implementation-report.md`) by keeping both sections.
4. Apply merged migrations to the dev project: dry run first (`npm run cloud -- db:push:dry`, or `node scripts/mgmt-sql.mjs dry <file>` when the pooler is down), then apply, then the security advisor. Dev project only (P-21).
5. Run the live suites (`tests/security`, `tests/acceptance`) against a production build with the real database; use a longer test timeout if the network is slow.
6. Fill `implementation-report.md`, `validation-report.md`, `test.md`, traceability and `issues.md`; ask the owner to approve the M2 Green Gate.
