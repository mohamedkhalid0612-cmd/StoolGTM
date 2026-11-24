# M3: Research Pipeline

> Status: **BUILT AND VERIFIED** · Gate: 🟡 PASS WITH NON-BLOCKING ISSUES (awaiting owner approval); see `validation-report.md`

## Goal

Each accepted company is researched in the background, politely and lawfully: robots.txt first, own domain only, at most 10 pages at 1 request per second through Firecrawl's basic proxy, with cancellation, retries and a full run log.

## Scope

**In scope**
- Supabase Queues + pg_cron; `research-company` Edge Function (one company per run)
- DNS check, robots.txt, page selection, same-site/redirect checks, rate limiter, Firecrawl wrapper (basic proxy asserted)
- Cancel, retry (3 attempts), `FAILED`, run log
- Research progress UI and run-log view

**Out of scope**
- Claude extraction and scoring (M4)

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| FR-RES-1 | P0 | Gate checks (suppression, client, duplicate, hold) run before any fetch | AC09 |
| FR-RES-2 | P0 | robots.txt checked by our code first; own domain only; ≤10 pages; ≤1 request/second per domain; identified user-agent | AC12 |
| FR-RES-3 | P0 | Firecrawl `/scrape` only, **basic proxy only**; no `/crawl`, `/map`, `/search`; no stealth or auto proxy | — |
| FR-RES-4 | P0 | One retry for timeouts/5xx; none for 401/403/429; CAPTCHA or login wall → `RESTRICTED` | AC11 |
| FR-RES-5 | P0 | Redirect to a different registrable domain → `RESTRICTED` (`DOMAIN_REDIRECT`) | AC13 |
| FR-RES-6 | P0 | Store URL, time and ≤300-character snippet per finding; discard the rest of the page markdown | — |
| FR-RES-8 | P0 | Research runs as background jobs: one company per Edge Function run, from a Supabase queue | — |
| FR-CAP-4 | P0 | Run cancellation stops before the next Firecrawl call; findings kept as `PARTIAL`; no draft | AC33 |
| FR-LOG-2 | P0 | Run log per research job: URLs, robots decisions, status codes, retries, findings, validator results, injection flags | AC11, AC14 |
| NFR-PERF-2 | P0 | Research per company (10 pages at 1 request/second + Claude) | — |
| NFR-PERF-4 | P0 | Throughput | — |
| NFR-REL-2 | P0 | Failed jobs retried up to 3 times, then `FAILED` with a plain message; no draft from partial data | — |
| NFR-REL-3 | P0 | Claude or Firecrawl outage → jobs wait in the queue; nothing is lost | — |

**User stories:** US06 (**Bad site:** blocked website), US07 (**Bad site:** robots or redirect), US15 (Usage cap and cancellation)

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Frontend | WS-FE | Start research, progress statuses with plain-English messages, run-log view, cancel button |
| Backend | WS-BE | `/api/companies/[id]/research` (returns active run), `/api/runs/[id]/cancel`, caps check before queueing |
| Database | WS-BE | Research runs, run log, findings table (empty until M4); one-active-run partial index |
| Integration | WS-AI | Firecrawl `/scrape` (mock first; real when key exists) |
| Security | WS-SEC | Safety scan: proxy option always basic; no `/crawl`/`/map`/`/search`; injection flagging hooks |
| QA | WS-QA | Fixture sites: 403, robots disallow, redirect, unresolvable, slow, 429; AC11–AC14, AC33 |
| AI pipeline | WS-AI | Queue/cron migrations, Edge Function, `lib/research` |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- AS-11 Firecrawl key (real tests only)
- AS-10 Supabase

## Dependencies

- M2 🟢
- SP-01–SP-03 results

**Inputs:** Gated companies · **Outputs:** Fetched page markdown (in memory) and run logs

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| AC11 | US06 | **Bad site** | No retry; `RESTRICTED`; no draft |
| AC12 | US07 | **Bad site** | 0 pages fetched; `RESTRICTED` |
| AC13 | US07 | **Bad site** | Stop at redirect; `parking.example` never fetched; `RESTRICTED` (`DOMAIN_REDIRECT`) |
| AC14 | US07 | **Bad site** | `UNREACHABLE`; no draft |
| AC33 | US15 | Cancellation | Stops before next fetch; findings kept as `PARTIAL`; `CANCELLED`; no draft |

## Exit criteria (Green Gate)

- AC11–AC14, AC33 PASS on fixtures
- 0 stealth/auto-proxy calls (scan + test)
- Real Firecrawl test PASS or BLOCKED (key missing)
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- AN-07, AN-08, RK17, RK19

## Open questions

- Per-page timeout value

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
