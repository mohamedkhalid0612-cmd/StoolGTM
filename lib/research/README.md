# lib/research and lib/ai: public API (WS-AI, M1)

Plain TypeScript. Only Web APIs (`fetch`, `URL`, `AbortController`, `crypto.randomUUID`, `Date`), so it runs in Node, Vitest and Deno Edge Functions. Dependencies are injected (`fetch`, clock, `isCancelled`, env). No API keys are read from the environment inside this code. Relative imports only, no `@/` alias.

Requirement map: FR-RES-1..7, FR-PRV-2, FR-CAP-4 (cancellation hook), rules R2 to R5.

## For WS-BE (import, company create, suppression and client checks)

```ts
import {
  normalizeDomain,            // (input: string) => string. Lower-case, strips scheme/credentials/path/port/www./trailing dots, IDN -> punycode. Does not validate.
  normalizeAndValidateDomain, // (input: string) => { ok: true; domain; registrable } | { ok: false; reason: "EMPTY"|"INVALID_SYNTAX"|"IP_ADDRESS"|"NO_REGISTRABLE_DOMAIN"; normalized }
  validateNormalizedDomain,   // validate an already normalized host
  getRegistrableDomain,       // (hostOrUrl) => string | null   (tldts)
  isSameSite,                 // (a, b) => boolean, same registrable domain
  isSameOrSubdomain,          // (host, parent) => boolean, label boundary
  checkRedirect,              // (requestedUrl, finalUrl) => { redirected: false } | { redirected: true; code: "DOMAIN_REDIRECT"; finalHost }
} from "@/lib/research/domain";

import { matchDomainList, isSuppressedDomain, isExistingClientDomain } from "@/lib/research/lists";
// matchDomainList(domain, entries) => matching entry | null
// shop.marigold.example matches an entry marigold.example; the parent does NOT match a listed subdomain; notmarigold.example never matches.
```

Always normalize BEFORE validating (`normalizeAndValidateDomain` does both in the right order). Store `domain` (normalized host) and use `registrable` for duplicate detection if needed.

## For M3 (research-company Edge Function), in pipeline order (PRD §7.5)

| Step | Import | Signature |
|------|--------|-----------|
| robots (3) | `fetchRobotsPolicy` from `research/robots` | `(host, { fetch, timeoutMs? }) => Promise<RobotsPolicy>`; `policy.disallowAll`, `policy.isAllowed(url)`, `policy.crawlDelayMs`, `policy.outcome`. Never throws. Constants `PRODUCT_USER_AGENT`, `ROBOTS_PRODUCT_TOKEN` |
| pages (4) | `selectCandidatePages` from `research/pages` | `(domain, homeMarkdown?, max = 10) => string[]`; fixed list first, then same-site keyword links; `baselineUrls(domain)` |
| limits | `DomainRateLimiter`, `PageBudget`, `systemClock` from `research/rate-limit` | `limiter.acquire(url)`; `budget.tryConsume()`; `new PageBudget(limits.max_pages)` (hard cap 10) |
| fetch (5-7) | `createFirecrawlFetcher` from `research/fetch/firecrawl` | `({ apiKey, fetch, timeoutMs?, isCancelled?, sleep?, retryDelayMs? }) => PageFetcher`; `fetchPage(url) => { finalUrl, status, markdown }`; throws `ResearchFetchError` with `code` |
| guard | `createPoliteFetcher` from `research/fetch/polite` | `({ allowedDomain, robots, limiter, budget, fetchPage, isCancelled? }) => PageFetcher`. Order per call: cancelled, same domain, robots, budget, 1 rps, fetch. USE THIS in the function so no rule can be skipped |
| flags | `detectInjection`, `injectionWarning` from `research/injection` | `injectionWarning(url, text) => ResearchWarning \| null` (flag only) |
| AI (8) | `createExtractor(env)`, `extractPage` from `ai/extract` | `extractPage({ extractor, page: { url, markdown, retrievedAt }, company: { name }, icp: { criteria, freshness_months }, now }) => { findings: Finding[]; warnings }`; throws `ExtractionError` (`SCHEMA_FAILED` => NEEDS_RESOLUTION, `AI_UNAVAILABLE` => retry/FAILED) |
| verify (9) | `markConflicts` from `research/verify` | `(findings) => Finding[]` over ALL findings of the company (cross-page `CONFLICTING`). `verifyFinding`/`verifyExtraction` are called inside `extractPage` |

`ResearchFetchError.code` mapping for the job:

| code | Company status / warning |
|------|--------------------------|
| `RESTRICTED` (403/429/401 page, CAPTCHA, login wall) | `RESTRICTED`, stop, no retry |
| `DOMAIN_REDIRECT` | `RESTRICTED` + warning `DOMAIN_REDIRECT` (`details.finalUrl`) |
| `ROBOTS_DISALLOWED` (or `policy.disallowAll` before any fetch) | `RESTRICTED` + warning `ROBOTS_DISALLOWED`; zero Firecrawl calls |
| `FETCH_FAILED` | retryable by the queue (up to 3), then `FAILED` |
| `CANCELLED` | stop, keep findings as PARTIAL (FR-CAP-4) |
| `OUT_OF_SCOPE`, `BUDGET_EXHAUSTED` | skip the URL / stop fetching |

A fetched page with HTTP 404 is returned normally with empty markdown; skip it.

## The whole pipeline in one call (M2 library, `research/pipeline`)

```ts
import { runResearchPipeline } from "@/lib/research/pipeline";
const { output, log, retryable } = await runResearchPipeline(jobInput, { fetchPage, fetchRobots: fetch, clock: systemClock, isCancelled, extractor, logger }, { blocked });
```

Runs every step in the table above in order and returns the `ResearchJobOutput` plus run-log entries (no page text, no secrets). Do not rely on `policy.disallowAll` alone: `Disallow: /` is a rule set, the pipeline also stops when every candidate page is disallowed. Design and status table: `project-docs/research-pipeline-design.md`.

## Run executor (M3)

```ts
import { executeRun } from "@/lib/research/run-executor"; // portable: relative imports only inside lib/research
const result = await executeRun(runId, store /* RunStorePort */, { fetchPage, fetchRobots: fetch, clock: systemClock, retryUnreachable?: boolean });
// result.kind: "not_claimed" | "finished" | "requeued" (keep the queue message) | "failed_final"
```

See `project-docs/research-pipeline-design.md` section 7. Pipeline option `skipExtraction` (M3): pages are read, 0 findings, status RESEARCHED.

## Decisions documented in code

- robots.txt unavailable/unreachable (header of `robots.ts`): 404/410 allow; 401/403/429, 5xx, timeout, bad redirect, oversize disallow all (stricter than RFC 9309 for 401/403/429).
- Firecrawl facts and sources are cited at the top of `fetch/firecrawl.ts` (v2 `/scrape`, `proxy: "basic"`, `timeout` in ms). `metadata` placement in the response and the way blocked pages surface were not fully visible in the docs: verify against one live response in M3.
- API-level Firecrawl 401/402/403/429 (our key, credits, plan limit) are `FETCH_FAILED` without retry, NOT a site block. Target-page status in `metadata.statusCode` 401/403/429 is `RESTRICTED`.
- Verification: snippet must be found (case-sensitive, whitespace, quotes and ellipses normalized) and supported by the claim, else `AI_HYPOTHESIS` with no snippet or URL. Month-only dates use the last day of the month. Conflicts: VERIFIED findings with the same `field` and different numbers.

## Tests and fixtures

`lib/research/__fixtures__/sites.ts` (`.example` domains only), `fetch/mock.ts` (`createMockFirecrawl`, `createMockPageFetcher`, `createMockRobotsFetch`: real wrapper over a fake transport, records `calls`), `lib/ai/mock.ts` (`createMockExtractor`). `AI_PROVIDER=mock` is the default.
