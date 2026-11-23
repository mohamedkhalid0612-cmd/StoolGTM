# Milestone 1 Kickoff Pack (ready; NOT started)

> Status: prepared 2026-11-23. **No session starts until the owner says yes** (owner instruction: "ask my permission before starting Milestone 1") **and** the launch pre-conditions below are met. Source: `coordination.md`, `milestone-01-identity-org-shell/`, `design-direction.md`.

## Launch pre-conditions

| # | Condition | Status |
|---|-----------|--------|
| 1 | Owner permission to start M1 | ✅ Given 2026-11-23 (P-20) |
| 2 | GitHub token sees StoolGTM with Contents/Workflows/Pull requests = Read and write; first push done | ✅ Done 2026-11-23 |
| 3 | GitHub CI green on `main` (closes M0-I1, T-M0-02) | ✅ CI #1 green (owner screenshot) |
| 4 | Coordinator dependency PR merged: Tailwind CSS 4.3.5 (+ @tailwindcss/postcss, postcss), Framer Motion 14.14.0, Lucide React 1.78.0 (Inter is added by WS-FE via next/font, no package). Prepared on branch `coord/m1-dependencies`, checks green locally | ✅ Merged to `main` in commit 0813aba (CI green) |
| 5 | `main` protected: required checks "app" and "database"; merges by coordinator (D-09 decided) | ⏳ Owner sets branch protection on GitHub after the first push |
| 6 | UI gate inputs (prompt, reference, name, wordmark) | ✅ Done (D-06, P-19) |

## Migration timestamp blocks for M1 (coordination.md §4)

| Workstream | Tag | Block |
|------------|-----|-------|
| WS-BE | `be` | `20261124010000`–`20261124019999` |
| WS-AI | `ai` | `20261124020000`–`20261124029999` |
| WS-SEC | `sec` | `20261124030000`–`20261124039999` |

## Merge order inside M1

contracts PR (coordinator, if needed) → `be` migrations + code → `sec` migrations (RLS, audit) → `ai` library code → FE → QA acceptance suites.

## Work packages (no two touch the same files)

| WS | M1 work package | Owns | Acceptance |
|----|-----------------|------|------------|
| **WS-FE** | Tailwind theme from `design-direction.md` §2; layout shell; sign-in/up; members; ICP form + history; StatusBadge/ProvenanceBadge; empty/loading/error states; keyboard + screen-reader support; `StoolGTM` text wordmark | `app/(ui)/**`, `components/**`, `styles/**`, `lib/ui/**`, `app/globals.css` | AC01, AC02 (UI side); NFR-A11Y |
| **WS-BE** | `requireRole` guard; org/membership/ICP routes; ICP versioning; invitation flow (Supabase built-in email for dev, D-10) | `app/api/**`, `lib/server/**`, `lib/domain/**`, `*_be_m1_*.sql` | AC01, AC02, AC27 |
| **WS-SEC** | RLS policies for M1 tables (org-scoped, role-aware); audit inserts for role/ICP changes; cross-org 404 tests; grants review for every new table | `*_sec_m1_*.sql`, `lib/security/**`, `tests/security/**`, `scripts/safety-scan/**` | AC30, NFR-SEC-1–3 |
| **WS-AI** | Library work ahead only: `lib/research` (robots, domain checks, rate limiter, Firecrawl wrapper with basic-proxy assertion), extraction schema usage, mocks. No Edge Functions deployed in M1 | `lib/research/**`, `lib/ai/**` | Unit tests only (feeds M3) |
| **WS-QA** | Acceptance suites AC01, AC02, AC27, AC30; Supabase test helpers (`test_` orgs with cleanup); fixture-site skeleton; Playwright setup for our own app | `tests/acceptance/**`, `tests/fixtures/**`, `tests/support/**`, `tests/e2e/**` | AC01, AC02, AC27, AC30 |
| **Coordinator** | Dependency PR, merges, regression runs, M1 Green Gate, traceability | root configs, `lib/contracts/**`, `project-docs/**` | M1 validation report |

## Standing rules sent to every session

See the brief template in `coordination.md` §7. Additions for this project:
- Work in your own git worktree; branch `ws/<stream>/m1-<topic>`.
- Windows path contains `&`: use the npm scripts (they call tools via `node node_modules/...`); never `npx`.
- Cloud dev project is shared: tests create `test_<run-id>_` organizations and delete them; **never** reset or drop; migrations are new files only.
- Never print, log or paste credentials. `.env` is read through the helpers; worktrees without `.env` use the main checkout's.
- Every new table needs explicit grants in a `sec` migration (ERR-CO-009).
- Record every error in your own section of `errors-log.md`.
- Claude gets no tools; Firecrawl `/scrape` with basic proxy only; no automated LinkedIn; no email guessing; no bulk approve.

## What the owner will see

At most one coordinator report per milestone plus any blocking question; each workstream reports PR links and real test output to the coordinator only. M1 ends with `validation-report.md` and a 🟢/🟡/🔴 for the owner to approve before M2.

## Integration runbook (coordinator, after each PR)

1. Review the PR diff against the owner map (`coordination.md` §2); reject any file outside the author's folders.
2. `npm run check` and `npm run build` on the PR branch; CI result confirmed by the owner (ERR-CO-012).
3. Merge in order (BE → SEC → AI → FE → QA) with `npm run pr -- merge <n>`; rebase later PRs on the new `main`.
4. For merged migrations: `npm run cloud -- db:push:dry`, then `db:push --yes` (consent P-21, dev project only), then the security advisor (`db advisors --type security`).
5. Run the live suites (`tests/security`, `tests/acceptance`) with credentials from the main checkout `.env`; record real output in `test.md`.
6. Fill `implementation-report.md`, `validation-report.md`, traceability; ask the owner to approve the M1 Green Gate.
