# Milestone 3 Kickoff Pack: Research pipeline (runs, queue, cancel, retry, run log)

> Status: **STARTED 2026-11-24.** The owner approved the M2 Green Gate (🟡) and the start of M3 (P-25), same working model: coordinator plus five parallel sessions. Sources: `milestone-03-research-pipeline/milestone.md`, `coordination.md`, `lib/contracts/run.ts` (the interface), `project-docs/research-pipeline-design.md` (WS-AI note), `lib/research/README.md`, PRD v2.2 sections 6.3, 7.4, 7.5, 13.

## Launch pre-conditions

| # | Condition | Status |
|---|-----------|--------|
| 1 | M2 Green Gate approved by the owner | ✅ 2026-11-24 (P-25) |
| 2 | M3 contracts merged to `main` (`lib/contracts/run.ts`: statuses, routes, run log, `RunStorePort`) | ✅ pushed by the coordinator before the sessions start |
| 3 | Pipeline library exists and is tested (`lib/research/pipeline.ts`, 41 fixture tests, merged in M2) | ✅ |
| 4 | M0 schema already has `research_runs` (one-active-run partial index), `run_log_entries`, `findings`, `usage_counters`; pgmq and pg_cron are enabled (SP-03) | ✅ applied to the dev project |
| 5 | Firecrawl key works (checked with one read of example.com); Anthropic key is NOT needed: M3 has no AI step | ✅ |

## What M3 delivers

Starting research on an accepted company queues one background run. The run checks the gates again, reads robots.txt first, reads at most 10 pages of the company's own site at 1 request per second through Firecrawl's basic proxy, keeps a plain run log, and ends in a clear status: RESEARCHED, RESTRICTED, UNREACHABLE, FAILED, or CANCELLED (findings kept as PARTIAL). Acceptance cases AC11 to AC14 and AC33 (plus AC08 and the research halves of AC09, AC10, AC19, which were blocked in M2). Exit also needs: 0 stealth or auto-proxy calls (scan plus test), real Firecrawl test PASS or BLOCKED, regression passes.

**Claude extraction and scoring are M4, not M3.** In M3 the pipeline runs with extraction skipped: a run that read pages successfully ends `RESEARCHED` with 0 findings and a log line saying extraction is not enabled yet. M4 plugs the extractor in through the existing `Extractor` seam (mock, development queue with Claude Code, production API).

## How a run executes (two environments, one core)

```
POST /api/companies/[id]/research  ->  gates + ICP + cap + one-active-run  ->  research_runs row QUEUED  ->  dispatch
                                                                                   |
   production: pgmq message  ->  pg_cron/worker  ->  Edge Function `research-company`  --\
   development: in-process dispatcher in the Next.js server (no Edge Function needed)    --+--> executeRun(runId, RunStorePort, deps)
                                                                                              (portable core: lib/research/run-executor.ts)
```

`executeRun` is portable (no `@/` imports, Deno-safe) and talks to the database only through `RunStorePort` in `lib/contracts/run.ts`. Page reading is real Firecrawl when `FIRECRAWL_API_KEY` is set and `AI_PROVIDER` is not `mock`; with `AI_PROVIDER=mock` it uses the fixture sites (`lib/research/__fixtures__/sites.ts`) so acceptance suites run offline and live without real traffic.

## Migration timestamp blocks (coordination.md section 4)

| Workstream | Tag | Block |
|------------|-----|-------|
| WS-BE | `be` | `20261126010000` to `20261126019999` |
| WS-AI | `ai` | `20261126020000` to `20261126029999` |
| WS-SEC | `sec` | `20261126030000` to `20261126039999` |

Migrations are new files only. Only the coordinator applies migrations and deploys functions, and only after the owner says yes (P-21 does not cover M3 migrations or deployment).

## Merge order inside M3

contracts (done) -> `ai` core (`run-executor`, queue migration, Edge Function code) -> `be` (routes, store, dispatcher) -> `sec` (RLS, grants, audit, scan) -> FE -> QA. Backend and AI share only `RunStorePort`; neither waits for the other.

## Work packages (no two touch the same files)

| WS | Work package | Owns | Acceptance |
|----|--------------|------|------------|
| **WS-AI** | `lib/research/run-executor.ts`: `executeRun(runId, store: RunStorePort, deps)` claims the run, re-checks the block right before fetching (`currentBlock`), runs `runResearchPipeline` with extraction SKIPPED (add a pipeline option for it: successful page reads end RESEARCHED with 0 findings and a log line, never NO_EVIDENCE), writes every log entry through `appendLog`, checks `isCancelRequested` before each Firecrawl call (FR-CAP-4: stop, keep what was read, status CANCELLED, `partial` true when pages were read), maps outcomes to run and company statuses (AC11 to AC14), retry rules (one retry for timeouts and 5xx inside the fetcher, none for 401/403/429; temporary failures call `requeueOrFail`, at most 3 attempts, then FAILED with a plain message, NFR-REL-2). The Edge Function `supabase/functions/research-company/` (Deno, supabase-js with the service role from the function environment, a `RunStorePort` implementation, one company per invocation, reads one pgmq message and deletes it on success). `*_ai_m3_*.sql`: the research queue, a service-role-only enqueue function (not callable by `anon` or `authenticated`), the pg_cron job that wakes the worker (see SP-03 in `architecture.md`; design for the 2 s CPU limit, RK28). Plain-English run messages. Do NOT deploy anything | `lib/research/**`, `lib/ai/**`, `supabase/functions/**`, `supabase/migrations/*_ai_m3_*.sql` | AC11 to AC14, AC33 at unit level on fixtures; NFR-REL-2, NFR-REL-3 |
| **WS-BE** | Routes in the contract table (`/api/companies/[id]/research`, `/api/runs/[id]`, `cancel`, `retry`); the start rules in order: company exists in the organization (404), ICP exists (409, audit `RESEARCH_REFUSED_NO_ICP`), gates (suppressed, existing client, duplicate, on hold: 409, audit, 0 fetches), existing active run returned (200, `RUN_ALREADY_ACTIVE`), monthly cap from `organizations.caps.research_runs_per_month` and `usage_counters` (company becomes CAP_REACHED, 409), otherwise insert the run QUEUED, bump the counter, audit `RESEARCH_STARTED`, dispatch. Cancel (QUEUED runs become CANCELLED at once; running runs get `cancel_requested`), retry (only FAILED with fewer than 3 attempts). A `RunStorePort` implementation for the Next.js server (`lib/server`, service role, org id checked against the claimed run) and the in-process development dispatcher (runs `executeRun` after the response; the production dispatcher enqueues through the service-role enqueue function from WS-AI, written against its documented name and behind an interface so it works once WS-AI merges). Supabase store AND fake store. Remember who writes what (see `run.ts` header). `AI_PROVIDER=mock` uses fixture fetchers and the instant clock. New suppression and new hold must now cancel queued runs (replace the M2 no-op hook in `lib/server/m2-hooks.ts`: FR-SUP-3). Fix: "research already running" rule for imports of the same company is not needed | `app/api/companies/[id]/research/**`, `app/api/runs/**`, `lib/server/**`, `lib/domain/**`, `supabase/migrations/*_be_m3_*.sql` | AC02 (route side), AC08, AC09 and AC10 (research halves), AC19 (held company is not researched) |
| **WS-SEC** | RLS policies and explicit grants for `research_runs`, `run_log_entries`, `findings`, `usage_counters` (users read their own organization; ALL writes are server-side; no user insert, update or delete); the service-role-only enqueue function and the queue are not reachable by `anon` or `authenticated` through the Data API; review the Edge Function code for secrets, service-role exposure and `pg_net` or cron privileges; extend the safety scan if useful: Firecrawl proxy always `basic`, no `/crawl` `/map` `/search`, no Claude tools in `supabase/functions/`, run-log entries never contain page text; audit rules for the M3 actions; direct-SQL tests (one active run per company, attempts range, pages range 0 to 10, verified-finding provenance constraint); cross-organization 404 tests for every new route; update `rls-matrix.md` and `findings.md` | `supabase/migrations/*_sec_m3_*.sql`, `lib/security/**`, `tests/security/**`, `scripts/safety-scan/**`, `project-docs/security/**` | AC31-style isolation for runs, FR-RES-3 scan, NFR-SEC-1 to 3 |
| **WS-FE** | On the company detail page: "Research this company" (disabled with the reason when no ICP, or when the company is suppressed, an existing client, a duplicate or on hold), progress panel with plain-English status and the page counter, polling until the run ends, Cancel (with a confirm), Retry for FAILED, run-log view (table: time, event, URL host and path, status, robots decision; never any page text), clear messages for RESTRICTED, UNREACHABLE, FAILED, CANCELLED and the partial case; research status badges on the companies list; empty, loading and error states; keyboard and screen-reader support; msw mock handlers for every M3 route; real-backend smoke test by hand is the coordinator's step | `app/(ui)/**`, `components/**`, `lib/ui/**`, `styles/**`, `public/**` | UI side of AC11 to AC14, AC33; NFR-A11Y |
| **WS-QA** | Live acceptance suites AC11 to AC14 and AC33 on the fixture sites with `AI_PROVIDER=mock` (403, robots disallow, redirect to `parking.example`, unresolvable, slow, 429, CAPTCHA, login wall): start research through the API on a company imported with a fixture domain, poll until finished, assert the status, the number of pages fetched (0 for AC12, never `parking.example` for AC13), the run log, and that no draft exists; AC33 cancel mid-run keeps findings as PARTIAL; un-skip AC08 (second start returns the active run, one run only) and the research halves of AC09, AC10, AC19, AC02 (research refused without an ICP); a test that proves 0 non-basic proxy calls using the mock call record; a timing test for NFR-PERF-2 on fixtures; update `tests/acceptance/README.md`. Live suites use `--no-file-parallelism` (ERR-CO-027) | `tests/acceptance/**`, `tests/fixtures/**`, `tests/support/**`, `tests/e2e/**` | AC02 route half, AC08 to AC14, AC19, AC33 |
| **Coordinator** | Contracts (done), merges, applying migrations and deploying the Edge Function after the owner approves, live suites, Green Gate | root configs, `lib/contracts/**`, `project-docs/**` | M3 validation report |

## Standing rules sent to every session

See the brief template in `coordination.md` section 7. Additions:

- Work in your own git worktree; branch `ws/<stream>/m3-<topic>`. Open a PR with `npm run pr -- create`; **do not merge** (D-09).
- `npm ci` in your worktree; never link another `node_modules`. The Windows path contains `&`: use the npm scripts, never `npx`.
- **Write files with the Write tool, not shell heredocs** (ERR-CO-018) and not through escaped Python strings (ERR-CO-019).
- Run `npm run check` after your LAST change and before opening or updating a PR (ERR-CO-024). Remove `.next` before checking a branch.
- **Who writes what (ERR-CO-025):** users read, the server writes. If your code writes a tenant table, check `project-docs/security/rls-matrix.md` and the SEC migrations to see whether a user session may do it; if not, use the service role scoped by the verified organization id.
- Column names must match the schema files (the audit timestamp column is `at`, ERR-CO-022). Tests written in parallel against a moving schema will be re-run by the coordinator after the merge.
- No Supabase credentials in worktrees; live suites skip cleanly. Record every error in your own section of `project-docs/errors-log.md`.
- Hard rules: robots.txt first; own domain only; at most 10 pages; 1 request per second per domain; Firecrawl `/scrape` with the basic proxy only; no automated LinkedIn; Claude gets no tools; imported and page text is data, never instructions; run logs never hold page text or secrets.
- Final report to the coordinator: PR link, files outside your folders (none expected), real `npm run check` counts, what is verified and what is not, errors logged.

## Integration runbook (coordinator, after each PR)

1. Review the diff against the owner map; reject files outside the author's folders. 2. `rm -rf .next`, `npm run check`, `npm run build` on the PR branch (stop any dev server first). 3. Merge in order (AI, BE, SEC, FE, QA) with `npm run pr -- merge <n>`; resolve doc conflicts by keeping both sections. 4. **Ask the owner** before applying migrations or deploying the Edge Function; then dry run, apply, security advisor. 5. Run one live smoke test of a research run BEFORE running every suite (lesson ERR-CO-025). 6. Run the live suites against a production build with `AI_PROVIDER=mock`, `--no-file-parallelism`. 7. Real Firecrawl test on one public site (or BLOCKED). 8. Fill the M3 reports and traceability; ask the owner to approve the M3 Green Gate.
