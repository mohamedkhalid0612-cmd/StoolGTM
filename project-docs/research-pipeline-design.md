# Research pipeline design note (WS-AI, Milestone 2, ahead of M3)

> Status: library only. `lib/research/pipeline.ts` exists and is tested on fixture sites. Nothing is wired to a route, no Edge Function is deployed, no real service is called. Requirements: FR-RES-1 to 7, FR-CAP-4, NFR-REL-2, PRD 7.5.

## 1. What the pipeline is

`runResearchPipeline(job, deps, options)` researches ONE company and returns `{ output, log, retryable }`.

- `job` is the existing `ResearchJobInput` (contract, unchanged). `output` is the existing `ResearchJobOutput`.
- `deps` are all injected: `fetchPage` (Firecrawl fetcher), `fetchRobots` (plain fetch), `clock`, `isCancelled`, `extractor`, `logger`, `newId`. The pipeline reads no environment variable and holds no key.
- `options.blocked` is the caller's gate result (`SUPPRESSED`, `BLOCKED_EXISTING_CLIENT`, `DUPLICATE`, `ON_HOLD`). The suppression and client checks stay in the caller (WS-BE `lib/domain/gates.ts`); when told `blocked`, the pipeline makes zero requests and returns that status.

Order (PRD 7.5): input check, blocked refusal, cancel check, robots.txt, page choice (`selectCandidatePages`), polite fetch (`createPoliteFetcher`, home page first, its links refine the list), injection scan (flag only), `extractPage` (model proposal, schema check, code verification), `markConflicts` over all findings.

## 2. Status mapping

| Situation | Status | `retryable` | Warning |
|-----------|--------|-------------|---------|
| At least one finding with a source (VERIFIED_SOURCE, STALE, CONFLICTING) | RESEARCHED | no | |
| Pages read, nothing sourced (hypotheses only, empty pages, all 404) | NO_EVIDENCE | no | |
| 403, 429, 401, CAPTCHA, login wall | RESTRICTED (stop, no retry) | no | SITE_INACCESSIBLE |
| Redirect to another registrable domain | RESTRICTED | no | DOMAIN_REDIRECT |
| robots.txt disallow-all, unreachable, or every candidate page disallowed | RESTRICTED, zero page requests | no | ROBOTS_DISALLOWED |
| Two page fetches in a row fail (`FETCH_FAILED`) and nothing was read | UNREACHABLE | yes | SITE_INACCESSIBLE |
| Model answer fails the schema twice | NEEDS_RESOLUTION (stop) | no | |
| Cancel requested (before start or between pages) | CANCELLED, findings so far kept (PARTIAL) | no | |
| `AI_UNAVAILABLE`, unexpected exception | FAILED | yes | |
| Invalid job, `allowed_domain` not the company's site | FAILED, zero requests | no | |
| Caller passed `blocked` | that status, zero requests | no | |

The queue owns the attempt counter: `retryable: true` means "may try again"; after 3 attempts the queue stores `FAILED` with a plain message (NFR-REL-2). The pipeline itself never retries a run.

Decision to confirm in M3 review: when a LATER page is restricted after earlier pages gave findings, the run stops with RESTRICTED and the earlier findings are still returned (never silently dropped, never used for a draft because the status is not RESEARCHED).

## 3. Rules kept inside the pipeline

| Rule | How |
|------|-----|
| Own domain only | `createPoliteFetcher` (OUT_OF_SCOPE); links to other sites are never selected |
| At most 10 pages | `PageBudget` (`min(limits.max_pages, 10)`) and a request counter behind `pages_fetched` |
| 1 request per second | `DomainRateLimiter` with the injected clock; `max_rps` below 1 only makes it slower |
| robots.txt first | fetched before any page; disallowed URL consumes no budget and no request |
| Basic proxy only | the injected Firecrawl fetcher asserts `proxy: "basic"` and the `/scrape` endpoint |
| Claude has no tools | the `Extractor` interface takes text and returns text; tests check the request has no `tools` (S4) |
| Page text is data | passed inside the marked block; injection text is flagged, never obeyed |
| Run log is clean | entries hold step, outcome, code, count and `host/path` only. No page text, no query string, no error message, no key. A throwing logger cannot change the result |

## 4. Plugging in the extraction step: the `Extractor` interface

`Extractor` is `{ extract(promptInput): Promise<unknown> }`. It returns RAW output; `extractPage` validates it against `ExtractionProposal` (one retry) and verifies every snippet in code. So any provider only has to return JSON text. Three providers fit the same seam:

1. **Mock** (`createMockExtractor`): tests and `AI_PROVIDER=mock`.
2. **Production API** (`createAnthropicExtractor`): the Edge Function `research-company` calls `runResearchPipeline` with `fetchPage = createFirecrawlFetcher(...)`, `fetchRobots = fetch`, `clock = systemClock`, `extractor = createExtractor(env)`, `isCancelled` reading the run row. The page fetch is the slow part; the extractor call is one request per page.
3. **Development queue** (`AI_PROVIDER=claude-code`, CR-004 pattern): described next. Not implemented now.

## 5. Development queue extraction task (design only)

The ICP queue works because the website read and the AI step are separate, and the AI step returns after a person tells Claude Code to process tasks. Extraction needs the same split, but the pipeline is one synchronous function and the queue answer arrives minutes later. Two ways to plug in without changing the pipeline:

**Option A (recommended): two-phase run, pipeline unchanged.** A `QueueExtractor` implements `Extractor`:

- `extract(input)` looks for `.dev-ai/results/<taskId>.json` where `taskId` is derived from `run_id` + page URL hash. If found, it returns the file content (raw, unvalidated, like the real API).
- If not found, it creates the task file (`kind: "extract"`, prompt file with the fixed system prompt and the marked data block, built by the existing `buildExtractionUserMessage`) once, and throws a typed `AwaitingAiError`.
- The pipeline maps `AwaitingAiError` to a new non-failing outcome `PENDING_AI` (see 5.1) and stops. The caller keeps the run in `RESEARCHING`, stores nothing final, and re-runs the pipeline when `GET /api/research/<run>` is polled and the answer files now exist. Page text for tasks is saved by the caller (same as the ICP task's saved page text), so a re-run does not need Firecrawl again: it injects a `fetchPage` that reads the saved text. The politeness limits still count from the first real fetch.
- Verification is the same code as production (`verifyExtraction` inside `extractPage`), so a hand-written answer with a false quote becomes `AI_HYPOTHESIS`.

**Option B: pipeline split into `readSite` and `extractAndFinish`.** Cleaner long term (read once, extract many times) but changes the public shape of the pipeline. Defer unless M3 wants it for retries without refetching.

### 5.1 Needed change when Option A is built (not done now)

`ExtractionError` gets no new code. A new `AwaitingAiError` is thrown by the queue extractor only; the pipeline catches it and returns `status: "RESEARCHING"` with `pending: true`. This needs one decision from the coordinator because `RESEARCHING` is a status the output contract allows but the pipeline never emitted until now. Until then `runResearchPipeline` treats an unknown exception from the extractor as `FAILED`, retryable, which is the safe default.

Dev-queue rules carried over from `dev-ai-workflow.md`: refused when `NODE_ENV=production`; `.dev-ai/` git-ignored; tasks of another organization are 404; an answer file is untrusted input; pages with injection markers are still flagged and are passed only as data inside the marked block; unattended tests use the mock.

## 6. Production API path (M3)

1. `POST /api/companies/<id>/research` (WS-BE) checks gates (suppression, existing client, hold, cap) and enqueues a message with the `ResearchJobInput`.
2. The queue worker (Edge Function) loads the job, builds deps, runs `runResearchPipeline`, writes `findings`, `warnings`, status and the run-log entries, and decides retry from `retryable` and the attempt count.
3. The status shown to the user comes from `output.status`; nothing else sets it.

## 7. M3 executor (WS-AI, built)

- `lib/research/run-executor.ts` `executeRun(runId, store, deps)`: claim, gate re-check (`currentBlock`) before any fetch, `runResearchPipeline` with the new option `skipExtraction` (read pages, no Claude: a run that read pages ends RESEARCHED with 0 findings and the log line "extraction is not enabled yet", never NO_EVIDENCE), a cancel check before every Firecrawl call, run log through `appendLog` (codes, counts and `host/path` only), outcome to run and company status with plain messages (`RUN_MESSAGES`).
- Retry: one retry for timeout and 5xx inside the fetcher, none for 401/403/429. Unexpected errors call `requeueOrFail` (at most 3 attempts, then FAILED, NFR-REL-2). An unreachable site is UNREACHABLE at once by default; with `deps.retryUnreachable` (the Edge Function sets it) it is requeued while attempts remain and the last attempt ends UNREACHABLE.
- Blocked at the gate: run CANCELLED, company keeps its blocking status, 0 requests (not even robots.txt).
- Edge Function `supabase/functions/research-company/` (Deno, not deployed): reads ONE pgmq message per invocation, deletes it only when the run ended or cannot be claimed; a requeued run keeps its message (redelivery after the 180 s visibility timeout is the back-off). Auth by header `x-worker-secret` (deploy with `--no-verify-jwt`).
- Migration `20261126020000_ai_m3_research_queue.sql`: queue `research_jobs`; `public.enqueue_research_run(uuid)`, `research_queue_read/delete/archive`, `research_wake_worker()`, all service-role only; cron job `research-worker-wake` every minute (needs Vault secrets `research_worker_url`, `research_worker_secret`).
- The Edge Function store keeps the run message and `partial` in the final run-log line `run_result` because the M0 `research_runs` table has no such columns.
- Known gaps: a run killed hard while RESEARCHING (platform limit) stays RESEARCHING until a stale-run sweep exists (not built); the function was not run on Deno here (no Deno in the workspace), and the shared libraries use extensionless imports, which needs `unstable: ["sloppy-imports"]` in the function's `deno.json`: verify at the first deploy.

## 8. M4 evidence and scoring (WS-AI, built)

Binding decisions: `project-docs/m4-kickoff.md`. What exists now:

- **Extraction is opt-in.** `executeRun(runId, store, deps)` skips extraction (M3 behaviour) unless `deps.extractor` (one call per page: mock, Anthropic API) or `deps.batchExtractor` (one call per run: the development queue) is given. After the pages are read: `extractPage` per page (or `verifyPageAnswer` per answer of a batch) -> every quote is checked against the page text in code (not on the page = `AI_HYPOTHESIS`, no snippet, no URL) -> staleness (`published_on` older than the ICP freshness) -> `markConflicts` over all pages (employee ranges compared as ranges, REGISTRY included) -> `markNameConflict` (the name in the file against a verified `company_name` fact, AC18) -> injection flag -> `store.saveFindings` -> `computeScore` -> `store.saveScore` -> run and company end `RESEARCHED` (scored), `NO_EVIDENCE` or `NEEDS_RESOLUTION`. `saveFindings` and `saveScore` are called only when the store provides them; scoring needs `claimed.icp.input`.
- **`computeScore`** (`lib/research/scoring.ts`): pure and portable, rules exactly as in the kickoff. One addition the kickoff leaves open: an open conflict is two or more `CONFLICTING` findings on `employee_count`, `industry` or `company_name`; it wins over `NO_EVIDENCE`. After a resolution the caller passes the chosen finding with its label restored (`VERIFIED_SOURCE`, or `USER_SUPPLIED` for the "Name in your file" fact) and leaves the rejected one out; one leftover `CONFLICTING` fact is not an open conflict and never decides.
- **Batch extraction seam.** `BatchExtractor.extractBatch(request, { isCancelled, onAwaiting })` returns raw per-page answers keyed by URL. While it waits, the pipeline logs the run-log event `awaiting_ai` (details `code: "awaiting_ai"`, fixed text "Waiting for Claude Code to answer the extraction task (development only)"); the run stays `RESEARCHING`. Cancel is checked on every poll and ends the run `CANCELLED`.
- **Development queue** (`lib/ai/queue-extractor.ts` portable, `lib/ai/dev-queue-fs.ts` Node only): one task per run, `kind: "extract"`, same `.dev-ai/` layout as the ICP queue (`tasks/<id>.json`, `<id>.prompt.md`, `results/<id>.json`, `<id>.rejected-<n>.json`, `logs/events.jsonl`). The task holds the fixed system prompt (`EXTRACT_TASK_SYSTEM_PROMPT`), one marked untrusted data block per page, and the answer schema: an array of per-page proposals, each with the page `url`. Poll every 2 s for up to 30 minutes. A wrong-shaped answer is moved aside and one rewrite is accepted. Pages in which code found instruction-like text are not put into the task at all (already flagged). Refused when `NODE_ENV=production`. The answer file is untrusted: URLs that are not in the task are ignored, every page answer is schema-checked and every quote is verified in code.
- **Mock fixtures** (`lib/ai/mock.ts` `FIXTURE_PROPOSALS`, sites in `lib/research/__fixtures__/sites.ts`): `northwind.example` (industry, 120 employees, expansion, hiring: 4 verified facts, AC24), `oldnews.example` (stale, AC16), `nothing.example` (no facts, AC15), `conflict.example` (120 vs 300, AC17), `pinecrest.example` (site calls itself "Pinecrest Freight Group"; use file name "Pinecrest Logistics Ltd", AC18), `inject.example` (flagged, AC22), `wrongquote.example` (quote not on the page).
- **Edge Function** (`supabase/functions/research-company`, not deployed): `claimRun` returns `icp.input` and `company.employees`; `saveFindings` upserts this run's rows by id (ids are kept: the score cites them) then deletes the company's older findings; `saveScore` inserts the new score then deletes older ones (no row for NO_EVIDENCE and NEEDS_RESOLUTION). Extraction runs only when the function secret `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` are set; otherwise M3 behaviour.
- The injection flag is not a column: it is in the run-log line `findings` (`details.injection_flagged`). The plain reason for NO_EVIDENCE and NEEDS_RESOLUTION is in the run's final message and the `score` log line.

Open items for M3 (not for this PR): verify the Firecrawl response `metadata` shape against one live call (documented in `lib/research/README.md`); decide where run-log entries are stored (table or JSON column); decide the `RESEARCHING` outcome for Option A.
