# CR-008 Kickoff Pack: Public mentions research (Phase 1)

> Status: **STARTED 2026-12-01.** Owner approved Phase 1 (P-39). Sources: `change-requests.md` CR-008, `lib/contracts/mentions.ts` (the interface, merged by the coordinator before the sessions start), `m4b-kickoff.md` (the discovery search this reuses), `research-pipeline-design.md`, `coordination.md`.

## What it delivers

While a company is researched, the platform also collects **public mentions** of it, automatically, from open sources, and shows them next to the website findings:

1. **Social links** the company lists on its own website (LinkedIn, Instagram, X, Facebook, YouTube): found in the pages the research already fetched, links only.
2. **Mentions**: the title and short snippet a search engine shows (Firecrawl search, D-15) for the company's PUBLIC social pages and for news, press and blog pages that name the company.

Phase 1 is **not** scraping. We never fetch a social platform page or any page outside the company's own site; we only read the search provider's snippet. Personal profiles and posts by people are dropped. Mentions are context, labelled "From a public search result, not verified"; they never decide a score and a draft may not cite them as verified.

## Design decisions (coordinator, binding)

1. **No model.** Classification, filtering and ranking are pure code. Snippets and titles are untrusted data: code only, rendered as text, never HTML, never sent to an AI, never in logs or audit beyond the host and counts.
2. **Search port reuse.** The `DiscoverySearch` port of M4b gets an optional second argument: `search(q, opts?: { includeDomains?: string[]; limit?: number })`. The Firecrawl provider adds `includeDomains` (documented hostnames-only field) to its allowed body keys; nothing else changes (snippets only, no scrape options). The same `DISCOVERY_PROVIDER` and `DISCOVERY_ALLOW_REAL=1` switches apply; with no provider set up the step is skipped with the message "Public search is not set up yet".
3. **Searches per company (at most `MENTION_SEARCHES_PER_COMPANY` = 3):** (a) social pages: query `"<company name>" <domain>` with `includeDomains` = all social hosts; (b) news and press: `"<company name>" <domain> news press` with `excludeDomains`-like filtering done in code (social hosts removed); (c) optional third only if (a) and (b) gave nothing: `"<company name>" <country name>`. Never an operator the engine mishandles (no `OR`, no `site:`); limit `MENTION_RESULTS_PER_SEARCH` each.
4. **Keep rules (pure, `lib/research/mentions/`):** keep a result only when its title or snippet contains the company name (normalised, whole-word, name length of at least 3) or its registrable domain; classify the platform by registrable domain (`PLATFORM_HOSTS`), else NEWS (known news hosts) or WEB; **drop** personal profiles and posts by people (`linkedin.com/in/`, `/pub/`, `/posts/`, `/feed/`, `/pulse/`, `/groups/`, x.com or twitter.com `/<handle>/status/`, instagram `/p/`, `/reel/`, `/stories/`, `/tv/`, facebook `/people/`, `/profile.php`, `/groups/`, youtube `/watch`, `/shorts/`, `/user/` pages of individuals), directories and databases (reuse the M4b company-only filter lists for job boards and directories), the company's own domain (already researched), duplicates by URL, and results whose snippet is empty. Company social pages kept: `linkedin.com/company/<x>` or `/school/`, instagram `/<handle>/`, `x.com/<handle>` (no status), facebook `/<page>/`, youtube `/@handle` or `/channel/`. Cap `MAX_MENTIONS_PER_COMPANY`, social pages first, then news by search order.
5. **Social links from the site (pure):** from the markdown or links of the pages already fetched (no extra request), take URLs on social hosts that match the company page patterns of decision 4; at most 20; record `found_on`. Add them to the mentions list as `social_links`; they also seed the search query context (a found LinkedIn company URL's handle may be searched exactly).
6. **Pipeline step.** After the website pages are fetched and before the run finishes, the executor calls `collectMentions(company, fetchedPages, search)` (WS-AI, `lib/research/mentions/run.ts`, pure and injectable) and saves the result with the run. Any failure (provider error, timeout, 429, bad shape) is caught: the run still finishes with its website findings and a run-log line and a warning "Public search did not finish". The run log gets a step `mentions` with counts only. A cancelled run skips the step. Robots.txt, the page budget and the 1 request per second apply to the website part as today; the search is a separate budget.
7. **Storage (WS-BE).** New table `company_mentions` (id, org_id, company_id, run_id, platform, source_url, title, snippet, retrieved_at) and `company_social_links` (id, org_id, company_id, run_id, platform, url, found_on), RLS on, users SELECT only, the server writes with the service role scoped by the verified organization id (ERR-CO-025); rows belong to a run; the latest finished run's rows are shown. `GET /api/companies/[id]/mentions` returns `MentionList` (all roles; 404 for another organization). Audit `MENTIONS_SAVED` with counts only.
8. **Cost guard.** At most 3 searches per research run, so a retry or a re-run costs again; the existing monthly research cap applies per run. Counts of searches are shown on the page.
9. **Page (WS-FE).** On the company research page a "Public sources" panel: the social links the company lists (opened as plain links with `rel="noopener noreferrer"`, scheme checked), then the mentions grouped by platform with the platform badge, title, quoted snippet and a source link, the `MENTIONS_NOTICE`, empty and skipped states ("Public search is not set up yet", "Nothing public found"), loading. Text only, never HTML. Mock backend for development.
10. **Scoring and drafts are untouched.** Mentions have no provenance label of M4 and never enter `computeScore`. M5 may show them as context labelled "From a public search result, not verified".
11. **Region and holds.** Unchanged (IN, AE, MY are now reviewed regions, P-39).
12. **Not built (Phase 2 and 3).** No official social APIs, no direct reading of any platform.

## Migration blocks

| WS | Block |
|----|-------|
| WS-BE | `20261202010000` to `20261202019999` |
| WS-SEC | `20261202030000` to `20261202039999` (sorts after the BE one) |

## Work packages

| WS | Work package | Owns |
|----|--------------|------|
| **WS-AI** | `lib/research/mentions/**` (pure): `social-links.ts`, `classify.ts` (platform, personal-profile drop, company-name match, directory drop), `queries.ts`, `run.ts` (`collectMentions`), `mock.ts` fixtures (company with socials on its site, company pages on LinkedIn/Instagram/X, personal profiles and posts that must be dropped, news about the company, news about another company with a similar name, empty results, provider failure); the optional `includeDomains` and `limit` second argument on the port and the Firecrawl provider (`lib/research/discovery/provider.ts`, `firecrawl-search.ts`, request builder and its tests; still snippets only); the executor hook seam signature in the PR; tests for every drop rule and honest cases | `lib/research/mentions/**`, `lib/research/discovery/provider.ts`, `firecrawl-search.ts` and their tests |
| **WS-BE** | The migration and stores (`store.ts`, `fake-store.ts`, `supabase-store.ts`), the executor integration (`lib/server/execute-run.ts` and the run-store port: call `collectMentions`, save, log counts, catch failures), `GET /api/companies/[id]/mentions`, audit `MENTIONS_SAVED`, tests; until the AI PR lands use a clearly named local stand-in with the exact signature from the kickoff | `app/api/companies/[id]/mentions/**`, `lib/server/**`, `lib/domain/**`, `supabase/migrations/*_be_*` |
| **WS-SEC** | Grants and RLS for the two tables, a guard trigger (platform in the enum, snippet at most 300, source_url not empty, no personal-profile URL patterns), tests: cross-organization 404, users cannot write, no personal profile can be stored (DB and API), no snippet or title in logs or audit, snippets rendered as text only, the research code never fetches a social host (extend the safety scan: only the search provider module may name a social host; no `fetch` of those hosts anywhere), the search is not called when no provider is set up | `supabase/migrations/*_sec_*`, `lib/security/**`, `tests/security/**`, `scripts/safety-scan/**`, `project-docs/security/**` |
| **WS-FE** | The "Public sources" panel and states (decision 9), API client, mock backend, helper tests, accessibility; screenshots if the pane is available | `components/research/**`, `lib/ui/**` (mentions parts), mocks |
| **WS-QA** | Live acceptance AC61 to AC66 on the mock provider, helper and self-test, README | `tests/acceptance/**`, `tests/support/**`, `tests/fixtures/**` |

## Acceptance cases

| AC | Check |
|----|-------|
| AC61 | A researched company has social links listed on its own site recorded as links only, each with `found_on`; links on other hosts are ignored |
| AC62 | Mentions are collected through the search port only; company social pages and news that name the company are kept, each with source URL, title and a snippet of at most 300 characters |
| AC63 | Personal profiles and posts by people, directories, the company's own domain, duplicates and results that do not name the company are dropped and counted; none is stored |
| AC64 | A search failure or no provider set up does not fail the research: the run finishes with its website findings, a warning and `searched: false`/a message; no snippet in logs or audit |
| AC65 | Mentions never change a score or a citable label; they are shown labelled as public search results, not verified |
| AC66 | Isolation: cross-organization 404 on `GET /api/companies/[id]/mentions`; users cannot write the tables; at most 3 searches per run |

## Standing rules

As in `m4b-kickoff.md`: worktree, branch `ws/<stream>/cr008-<topic>`, `npm ci`, `node node_modules/...` (never `npx`), Write tool for files with regexes (ERR-CO-035), `npm run check` in the foreground before commit, no real network or search call in any test, no credentials in worktrees, errors in your own section of `errors-log.md`, never merge. **No fetching of any social platform or third-party page, ever; company level only; untrusted text rendered as text.**
