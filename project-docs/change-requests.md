# Change Requests

> Any change to an approved requirement, decision or design is recorded here **before** it is implemented. Material changes need the owner's approval.

## How to raise a change

Copy the template, give it the next ID, and set Approval status to `PENDING`. The coordinator reviews it; the owner approves material changes.

```
### CR-NNN: <short title>
| Field | Value |
|-------|-------|
| Raised by / date | |
| Original requirement | (PRD ID and text) |
| Proposed change | |
| Reason | |
| Impact | |
| Affected milestones | |
| Technical impact | |
| UX impact | |
| Timeline impact | |
| Risk | |
| Recommendation | |
| Approval status | PENDING / APPROVED / REJECTED (by whom, date) |
```

## Change log

| ID | Title | Status |
|----|-------|--------|
| CR-001 | Develop directly against Supabase cloud; no Docker on the owner's machine | APPROVED (owner, 2026-11-23) |
| CR-002 | Add a public marketing landing page (milestone M1b) from the owner's UI prompt | APPROVED (owner, 2026-11-23) |
| CR-003 | Create the ICP automatically from the client's own website; no ICP form | APPROVED by owner instruction (2026-11-24); founder decision F9 provisional |
| CR-005 | ICP from the website: only verified facts, narrowed to the most important | APPROVED by owner instruction (2026-11-25) |
| CR-004 | Development AI provider: a local task queue processed by Claude Code in the IDE, instead of paid API calls | APPROVED by owner instruction (2026-11-24) |
| CR-006 | Lead discovery: the platform finds candidate companies from the ICP, filters the best matches, and only then does research start | FLOW APPROVED by owner instruction (2026-11-25); build waits on decision D-15 (discovery source) |
| CR-007 | ICP depth (qualification criteria, review and edit) and a three-offer step before lead generation; verified-only rule kept | APPROVED by owner instruction (2026-11-26): verified-only, staged, before M4b |

### CR-001: Develop directly against Supabase cloud (no local Docker)
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-23: "I do not want to use docker, I want to directly use supabase" |
| Original requirement | `architecture.md` §2 and PRD §7.1 "Local first": Supabase local development in Docker; spikes on Supabase local; database tests on Supabase local |
| Proposed change | Development, spikes and database tests use the **Supabase cloud project** (`stoolgtm` dev project). Migrations are applied with `supabase db push --db-url` (connection string from `.env`); Edge Functions are deployed with `supabase functions deploy` (personal access token from `.env`). No Docker on the owner's machine |
| Reason | Owner preference; avoids installing and running Docker locally |
| Impact | Simpler setup on the owner's PC. Every schema change reaches the cloud dev database immediately; tests share one database |
| Affected milestones | M0 (spikes, schema), M1–M6 (database and RLS tests), M7 (staging becomes a **second** Supabase project) |
| Technical impact | (1) The current cloud project is the **development** project; staging/production must be separate projects. (2) No `supabase db reset` against the cloud; tests create their own uniquely-named test organizations and delete them afterwards. (3) Edge Functions are tested after deployment, not with a local runtime. (4) CI keeps a **database job on GitHub's runner** (Docker runs on GitHub's servers, not the owner's PC) so migrations are still checked before they reach the cloud |
| UX impact | None |
| Timeline impact | Neutral to slightly faster for M0 |
| Risk | A bad migration affects the shared dev database (mitigated by CI migration check first and forward-only fix migrations); test data left behind (mitigated by cleanup and a `test_` org prefix); secrets in `.env` (connection string, access token) must never be committed (safety scan S1) |
| Recommendation | Approve, with the separate-projects rule above |
| Approval status | **APPROVED** by owner instruction, 2026-11-23 |

### CR-002: Public marketing landing page (new milestone M1b)
| Field | Value |
|-------|-------|
| Raised by / date | Owner UI design prompt, 2026-11-23 |
| Original requirement | PRD v2.2 has no public website; M1 is the logged-in app shell |
| Proposed change | Add milestone **M1b: Marketing landing page** (12 sections from the UI prompt) after the M1 app shell, using the same design system |
| Reason | Owner wants a premium public presence for StoolGTM |
| Impact | New frontend scope; no backend change |
| Affected milestones | M1b (new); shares the design system built in M1 |
| Technical impact | Public route group `app/(marketing)/` owned by WS-FE; Framer Motion, Tailwind, Lucide added |
| UX impact | New public pages; copy rewritten to match the product (P-15); social proof as labelled placeholders (P-16); no third-party logos |
| Timeline impact | Adds roughly one frontend workday; scheduled after M1 so the app is not delayed |
| Risk | Marketing copy drifting into claims the product can't support. Mitigated by P-15 and a copy review against PRD §5.6 at the M1b Green Gate |
| Recommendation | Approve as above |
| Approval status | **APPROVED** by owner, 2026-11-23 |

### Changes already anticipated (raise only if they happen)

| Possible change | Trigger |
|-----------------|---------|
| Run the research pipeline from a Next.js API route instead of Edge Functions | Spikes SP-01 to SP-03 fail |
| Move Germany from consent confirmation to full block | Founder decision F5 |
| Enable send-after-approval for a pilot agency | Founder decision F1 |

### CR-003: Automatic ICP from the client's website (replaces the ICP form as the main path)
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-24: StoolGTM should create the ICP by reading the client's website as an automated process; the client must not fill an ICP form, because the product goal is to reduce the client's work |
| Original requirement | FR-ICP-1 (Admin fills an ICP form), FR-ICP-4 (research needs a saved ICP); FR-P2-1 (P2: AI-suggested ICP from the client's website, Admin must confirm; needs founder decision F9); PRD section 5.5 and 6.2 (W2 AI-built ICP is P2) |
| Proposed change | (1) Onboarding asks for the organization name and the website address only. (2) The system reads the client's own public site (robots.txt first, own domain only, at most 8 pages, 1 request per second, Firecrawl basic proxy) and Claude proposes the ICP as JSON (no tools). (3) Code verifies every quoted snippet against the page text. (4) The result is saved automatically as ICP version 1 with source `website`, so research is enabled without any form. (5) Every field is labelled `stated` (supported by a verified snippet) or `inferred` (AI guess, not verified); the ICP page shows this and the evidence. (6) Admin may regenerate (new version) or adjust (new version, source `manual`) but is never required to. |
| Reason | Product goal: less work for the client |
| Impact | FR-ICP-1 becomes optional editing; FR-P2-1 moves into the MVP; "Admin must confirm" is replaced by automatic activation with visible labels and one-click regenerate, as the owner asked |
| Affected milestones | M1 (rework of ICP and onboarding), M3 and M4 reuse the same fetch and AI code, M6 (caps for generation runs), M7 |
| Technical impact | New column `organizations.website_url`; new columns `icp_versions.source` and `icp_versions.evidence`; new route `POST /api/icp/generate`; new code `lib/ai/icp.ts`, `lib/server/icp-generation.ts`; reuses `lib/research/*` guards. Needs ANTHROPIC_API_KEY and FIRECRAWL_API_KEY (not yet set, so live generation is BLOCKED; a clearly labelled mock mode exists for development) |
| UX impact | Sign-up to working ICP needs two inputs (name, website). Generation takes roughly 20 to 60 seconds with a progress screen. If the site cannot be read, a clear message and retry; the existing form stays as an optional fallback, not a step |
| Timeline impact | About one day of work; no change to M2 start |
| Risk | (a) An ICP is an inference about target customers and can be wrong: mitigated by labels, evidence, regenerate, and edit. (b) The user supplies a URL that we fetch: SSRF guard (public hosts only, DNS check), robots.txt, one site only. (c) Prompt injection from site text: page text is untrusted data, pages with injection markers are dropped, Claude has no tools (rule S4). (d) Cost: cap of 5 generations per organization per day. (e) Founder decision F9 is unsigned: provisional, like F2, F3, F5, F7, F8 |
| Recommendation | Approve |
| Approval status | **APPROVED** by owner instruction, 2026-11-24. F9 remains an open founder decision; the work proceeds as provisional (AN-06 pattern) |

### CR-004: Development AI provider "claude-code" (local task queue)
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-24: develop and evaluate the whole application locally without paid AI API calls, using Claude Code in the IDE as an interactive AI processor, while the backend stays ready for real AI APIs |
| Original requirement | PRD 7.6 and 7.7: Claude is called through the API with structured output (AI_PROVIDER `mock` or `anthropic`) |
| Proposed change | Add a third provider, `claude-code`, for DEVELOPMENT ONLY. The backend writes a pending AI task as a JSON file under `.dev-ai/tasks/`; the owner asks Claude Code to process pending tasks; Claude Code writes a structured result file; the backend validates it with the SAME verification code as production, saves it, and the frontend (polling) shows it. Production keeps `anthropic` and calls the API synchronously. Business logic, data structures and verification are shared; only the execution method differs |
| Reason | Avoid API cost while building and tuning prompts and workflows; evaluate real outputs on real websites |
| Impact | The ICP generation route can answer 202 "waiting for the AI" and the UI polls a task status route. Logs and results are saved for comparison between prompt versions |
| Affected milestones | M1 (ICP), then M3 (research extraction) and M5 (drafts) reuse the same queue |
| Technical impact | New `lib/ai/task-queue.ts` (file queue), `lib/ai/provider.ts` (mode resolution), route `GET /api/icp/generate/[taskId]`, CLI `scripts/ai-tasks.mjs`. No migration, no new table. `.dev-ai/` is git-ignored. Refused when NODE_ENV is production |
| UX impact | In development the UI shows "waiting for Claude Code" while a task is pending; in production the request completes in one go |
| Risk | (a) Website text enters the Claude Code session: it is untrusted DATA, never instructions (the same rule as the API prompts); pages with injection markers are already dropped before a task is written. (b) A result file is untrusted input: it is validated and every quote is checked against the page text by code. (c) This is NOT an unattended automation and not a way to turn a subscription into an API: a person starts each processing run. Unattended tests use the mock provider |
| Recommendation | Approve |
| Approval status | **APPROVED** by owner instruction, 2026-11-24. No paid API call is enabled |

### CR-005: ICP from the website contains only verified facts, narrowed to the most important
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-25: every ICP value must be verified (stated on the site), never an AI guess, because a client who has to check the facts himself makes the platform pointless; long lists (industries or services, countries) must be narrowed to the most in demand and the countries where most services are delivered; applicable to any client website |
| Original requirement | CR-003: fields labelled `stated` or `inferred` ("AI guess, not verified"); employee range and signals could be inferred; lists were as long as the site's text |
| Proposed change | (1) **Stated only.** Every ICP value needs an exact quote that code finds on the site and that supports the value; a value without a verified quote is dropped, never kept as a guess. The `inferred` label is no longer produced for new ICPs. (2) **Optional parts.** Employee range, signals and exclusions are included only when the site states them; otherwise they are left out (the ICP then has no size rule and the size criterion is not scored). Industries and countries are required: if none can be verified the result is "not enough information" and the client can add them by hand. (3) **Narrowing by code, not by AI.** The AI proposes every stated candidate with its quote; code counts how often the site mentions each candidate across the pages read (and on how many pages) and keeps the top 3 industries and the top 3 countries, with the counts shown ("3 most mentioned of 9 stated"). The ranking is reproducible and checkable. (4) Each kept value shows its own quote and source link. (5) Prompt version `icp-v2`. Old ICP versions keep their labels and display unchanged |
| Reason | The product goal is less work for the client: nothing on the ICP page should need re-checking |
| Impact | ICP contract: employee range optional (both or neither); evidence entries per value with mention counts; scoring skips C2 when the ICP has no size rule; ICP page and manual form updated; extraction prompt for ICP changes |
| Affected milestones | M1 (ICP), M3 and M4 (scoring input), M5 (drafts will use the ICP) |
| Technical impact | `lib/contracts/icp.ts`, `lib/contracts/evidence.ts`, `lib/contracts/run.ts`, `lib/ai/icp.ts`, `lib/ai/icp-mock.ts`, `lib/research/scoring.ts`, `lib/domain/*`, `lib/server/run-store.ts`, the Edge Function store, ICP screens and form, mocks and tests. No migration (the ICP criteria are JSON) |
| Risk | Fewer fields filled on sites that do not state them (by design); ranking by mentions can favour a repeated generic word, mitigated by requiring a supporting quote and by showing the counts; a client may want a different focus and can adjust by hand |
| Recommendation | Approve |
| Approval status | **APPROVED** by owner instruction, 2026-11-25 |

### CR-006: Lead discovery from the ICP, best-match filter, then research
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-25: "after the ICP is created, it finds and generates leads using the ICP; after finding leads it filters the best matching leads for the client; only after that does the AI research begin; the rest of the flow is as in the PRD" |
| Original requirement | PRD §6.2 steps W3 (generate leads, P2, "MVP: CSV / manual import"), W4 (LAYA filter, P2, "MVP: score fit in W8"), FR-P2-6 (automated lead generation, P2, "source undecided", open decision D7), §5.6 "bought or rented lists: not planned", FR-IMP-1/2 (leads come only from the user's own import) |
| Proposed change | **New flow:** W1 sign-up → W2 verified ICP (CR-003/005) → **W3 discovery** (find candidate companies that match the ICP) → **W4 best-match filter** (rank candidates against the ICP, keep the best N, client confirms the shortlist) → existing gates (normalize, validate, suppression, client, duplicate) → W7 research → W8 evidence and scoring → W9b draft → W12 approval → W13 copy/export. Nothing after W4 changes. CSV and manual import stay as a second way to bring companies in (they skip W3 and W4 and go straight to the gates, as today). |
| Rules that carry over unchanged | Company level only: name, website domain, country, and the public page that shows why it matches. **No personal data, no contact gathering, no email guessing** (W5, W6 and FR-P2-5 stay P2 / not planned). Research still reads only the company's own site (robots.txt first, 10 pages, 1 request per second, basic proxy). Every claim keeps its source and quote. No automatic sending. Human approval before any message leaves. |
| New requirements (draft IDs) | **FR-DSC-1** Discovery runs from the active ICP only; the query is built from the ICP's verified industries and countries and the run records the query. **FR-DSC-2** Every candidate has provenance: the source page URL and the quote that shows it matches. A candidate without both is dropped. **FR-DSC-3** Candidates are companies only: directories, marketplaces, social networks, news and job sites, and the client's own domain are filtered out; the filter list is in code and tested. **FR-DSC-4** Best-match filter is code, not AI: each candidate gets a per-criterion fit (industry, country, and size only if the ICP states one) with the matched quote, reusing the CR-005 counting. The top N (default 25, hard cap per run) go to the shortlist. **FR-DSC-5** The client sees the shortlist with the reason for each match and confirms it (can remove companies) before any research credit is spent. **FR-DSC-6** Discovery has a cap per organization per day and a visible count of what is used. **FR-DSC-7** Discovered companies are labelled `source = discovery` with a provenance note; they do not need the import attestation (no user list was uploaded) but pass every gate, including suppression and duplicates. **FR-DSC-8** Discovery and filter steps are written to the run log and audit log (no page text in logs). |
| New acceptance cases (draft) | **AC38** ICP with industries and countries yields a shortlist where each company has a source URL and quote. **AC39** A candidate without a quote or source is dropped. **AC40** Directory, social, news and the client's own domains never reach the shortlist. **AC41** Shortlist is ranked and capped at N; the match reason is shown per company. **AC42** Research does not start until the client confirms the shortlist; removed companies are never researched. **AC43** Suppressed, client and duplicate companies are stopped by the gates after discovery. **AC44** Daily discovery cap stops further runs with a clear message. **AC45** Cross-organization isolation: another organization cannot read or confirm this shortlist (404). |
| Reason | The product's goal is to save the client the work of finding companies; an import-only start leaves that work with the client |
| Impact | The product moves from "scores the companies you bring" to "finds, filters, researches and drafts". The PRD safety model is kept by staying company-level and source-linked. FR-P2-6 becomes P0 (by this CR); W3 and W4 become P0 for discovery, the LAYA model stays P2 (W4 is plain code in the MVP). |
| Affected milestones | **New milestone M4b: Lead discovery and shortlist**, built after the M4 gate and before M5. M2 (gates reused), M3 (research starts from the confirmed shortlist), M6 (caps and logs), traceability and the end-to-end demo in M7 |
| Technical impact | (1) Contract `lib/contracts/discovery.ts` (query, candidate, shortlist, run status). (2) Discovery provider port with a mock (fixtures, no network) and a real search provider behind it; real provider needs decision D-15. (3) Pure filter and ranking code in `lib/research/` or `lib/domain/` (company-only filter, fit counting). (4) Tables `discovery_runs` and `discovery_candidates` (RLS: users read, server writes with the service role, cross-organization = 404) plus insert-only audit. (5) API routes: start discovery, read shortlist, confirm shortlist (enqueues research for confirmed companies only). (6) Daily cap. (7) Development: mock fixtures plus an optional dev-queue task; no paid API. |
| UX impact | After the ICP page: "Find companies for me", progress, then the shortlist (company, country, why it matches with quote and link, remove button), then "Start research for N companies". Import stays available. |
| Timeline impact | Roughly 1.5 to 2 working days for five parallel workstreams (similar to M2). With the 2026-11-30 target this pushes M6 and M7 further into stretch (D-13). |
| Risk | (a) **Source and legality (D-15, open):** where candidates come from decides cost, terms of use and data protection. A search API or the company's own public pages are company-level and fit the PRD; a purchased contact database does not (PRD §5.6 "bought lists", personal data). (b) Search provider terms must allow this use: to be checked before building the real provider. (c) Search results can be thin or wrong: mitigated by requiring a quote and by the client confirming the shortlist. (d) Cost per search: mitigated by the daily cap. (e) A broad ICP can return generic sites: the company-only filter and the best-match ranking narrow it. |
| Open decisions | **D-15 (owner):** discovery source. Recommended: a web search API queried from the ICP (industry plus country), keeping only company sites, with a public company register (for example Companies House, already P1 FR-IMP-3) as an optional second source later. Not recommended: a bought contact database. **D-16 (owner):** the client confirms the shortlist before research (recommended, protects credits and accountability) or research starts automatically on the top N. **D-17 (owner):** default N (recommended 25) and daily discovery cap (recommended 3 runs per organization per day). |
| Recommendation | Approve the flow now; build the mock-backed pipeline, filter, shortlist and UI first (no external dependency); connect the real search provider only after D-15 and the provider's terms are checked |
| Approval status | **FLOW APPROVED** by owner instruction, 2026-11-25. Real source (D-15), confirmation step (D-16) and numbers (D-17) pending; recommendations above are used until answered |

### CR-007: Deeper ICP, then three offers, then lead generation
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-26 (long "Optimize ICP Generation and Offer Creation" brief) with two answers: **verified only** (no AI hypotheses in the ICP) and **staged, before M4b** |
| Original requirement | CR-003 (ICP created from the website, no form), CR-005 (only verified facts, narrowed to the most important), PRD W2 and W3, PRD P2 items "message personas" and "persona scoring", scoring in `lib/research/scoring.ts` (matches a researched company's industry against the ICP's industries) |
| Proposed change | **New journey:** 1 business information (website first, optional extra fields) → 2 ICP generation → 3 ICP review (edit, regenerate one section) → **4 three offers** → **5 select one offer** → 6 lead discovery (CR-006) → shortlist → research → the rest of the PRD flow. **Stage 1 = milestone M4c (ICP depth).** **Stage 2 = milestone M4d (offers and selection).** M4b (discovery) follows and uses the new qualification criteria and the selected offer. |
| How the brief meets the verified-only rule (owner decision) | Every ICP value has one of three labels: **Verified on your website** (exact quote found in code, as today), **From you** (the user typed or uploaded it, shown as the user's own statement) or **Not known** (shown as missing, with a targeted question). **No AI hypothesis labels.** Pain points, desired outcomes, buying triggers, objections, decision-maker roles and purchasing characteristics are kept only when the site states them or the user provides them. The brief's "assumptions" section is therefore empty by design; "missing information" and "validation recommendations" take its place. |
| Stage 1 (M4c): what is built | (1) **Optional "Tell us more" fields** (all optional): what you sell, price range, main value, what makes you different, best customers, customer problems, testimonials, pasted text or uploaded documents. These are "From you". The existing website-first flow stays; targeted questions appear only for critical missing items. (2) **Customer type** (B2B, B2C, B2B2C, other) taken from the site or the user; the fields shown adapt to it; **no company-only fields for a B2C business**. (3) **Fix of the "services versus customers" mix-up:** the ICP separates **what you sell** (the offering) from **who you sell to** (customer industries and segments). Scoring and discovery match against customer industries, never against your own services. If the site does not state customer industries the user is asked. (4) **Sections:** customer profile, pain points, desired outcomes, buying triggers, decision-maker roles, objections, purchasing characteristics, qualification criteria, validation. (5) **Qualification criteria are built by code from the verified and user-given fields:** must-have (customer industries, countries), good-to-have (size, signals, when stated), disqualifying (exclusions); these feed scoring (M4) and discovery (M4b). (6) **Confidence is computed by code** from how many sections have verified quotes or user input and how many are missing; the formula and its inputs are shown, never a free-form AI number. (7) **Missing information and validation recommendations** come from fixed templates chosen by what is missing (interviews, CRM review, survey, sales-call review), not from AI. (8) **Edit** any section (saves a new ICP version, shown as "From you"; versions stay immutable). **Regenerate one section** reads the website again (page text is never stored) and takes only that section from the fresh result. (9) TAM and buyer personas are **not generated**: TAM needs market data nobody can verify here, and personas are P2 in the PRD. The ICP shows decision-maker **roles** only, no named people. |
| Stage 2 (M4d): what is built | (1) **Exactly three offers** from the verified ICP, the "what you sell" facts and any user-given pricing: No-Brainer A (outcome-focused), No-Brainer B (risk-reversal or value-stacked, a different strategy from A), Regular Offer. Offers are **drafted proposals by the AI, labelled as such**, not facts: they may use creative wording but **no invented numbers, prices or customer results**. (2) **Guarantee safety is enforced in code, not only in the prompt:** every risk reversal carries `requires_approval = true` and the fixed label "Suggested guarantee, requires business approval before publishing"; a check rejects and regenerates guarantees of revenue, customers, sales, rankings or profit, vague conditions, or unlimited liability, and requires stated conditions and dependencies; pricing appears only when the user supplied it. (3) **Comparison screen** with three cards and badges (Outcome-Focused, Reduced-Risk / Value-Stacked, Standard Offer); view details, edit (saved with a Save changes button), regenerate one or all, copy. (4) **Select one offer, then a confirmation** ("Your selected offer will be used to guide your lead generation and outreach messaging"); selection is stored per ICP version and **blocks lead discovery until chosen**. (5) The selected offer and the qualification criteria are passed to discovery (M4b) and later to drafting (M5). |
| Data changes (draft) | New columns or tables, applied only with the owner's yes each time: ICP profile sections with labels and quotes on the ICP version; `offers` (three rows per ICP version, edited text, status) and an offer selection per ICP version; RLS as elsewhere (users read, server writes, cross-organization = 404). Contracts in `lib/contracts/icp.ts` and a new `lib/contracts/offers.ts` go through a coordinator PR first. |
| AI rules | Same as CR-004/005: development answers come from Claude Code through the file queue; production uses the paid API only after your approval and key. Page text and user-uploaded text are untrusted data. The model gets no tools. Every ICP value is checked in code against its quote or marked as the user's own input. Offer text is checked in code for forbidden guarantee patterns, fabricated numbers and missing conditions. |
| Reason | The ICP must be specific and usable for finding and qualifying leads, and the offer must be chosen before lead generation so outreach is aimed at what the customer wants |
| Impact | The product gains two review steps before discovery. The brief's full vision (hypothesis-based ICP, TAM, personas, research-supported items) is **not** built; those parts conflict with the verified-only decision and PRD P2. |
| Affected milestones | **New M4c** (ICP depth) and **M4d** (offers), both before M4b; M4 scoring reads the new qualification criteria; M4b discovery reads the criteria and the selected offer; M5 drafts use the selected offer; M7 end-to-end demo |
| Technical impact | `lib/contracts/icp.ts` and `lib/contracts/offers.ts`; `lib/ai/icp.ts` (new sections, per-section regenerate), new `lib/ai/offers.ts` and a pure `lib/ai/offer-guard.ts`; scoring input from qualification criteria (`lib/research/scoring.ts`); routes under `app/api/icp/**` and `app/api/offers/**`; ICP and offers screens in `components/icp/**` and `components/offers/**`; migrations by BE and SEC; dev queue task kinds `icp-section` and `offers`. |
| UX impact | Stepper: Business information, ICP, Review, Offers, Select, Find companies. Cards, badges, edit and regenerate controls, a confirmation dialog, loading, empty and error states, responsive layout, same design system. |
| Timeline impact | Roughly 3 to 4 working days for M4c and M4d with five parallel workstreams, before M4b (1.5 to 2 days). Against the 2026-11-30 target, M5, M6 and M7 move well past it. The schedule should be re-baselined (D-13). |
| Risk | (a) **Guarantee liability:** offers are proposals; code blocks risky guarantees and marks every one "requires approval"; the owner or client approves wording before any use (RK29). (b) **Thin ICPs** on sites that state little: shown honestly with missing items and questions; the user can add input. (c) **Scope size** (RK30): staged delivery with a gate after each stage. (d) Uploaded documents may hold personal data: text only, size limits, treated as data, no storage of the file beyond the extracted text (to confirm in the M4c kickoff). |
| Open decisions | **D-18 (owner):** schedule re-baseline given M4c and M4d before M4b (recommended: treat M6 and M7 as post 2026-11-30). **D-19 (owner):** which uploads are allowed in M4c (built in M4c: pasted text and plain-text or Markdown files (.txt, .md), up to 5 files of 20,000 characters each, read in the browser and sent as text; PDF and 2 MB files are a later step (M4c-I1)). |
| Recommendation | Approve; build M4c first with a gate, then M4d |
| Approval status | **APPROVED** by owner instruction, 2026-11-26 (verified-only, staged, before M4b). D-18 and D-19 pending; recommendations used until answered |

### CR-008: Automated open-source research beyond the company website (social media, news, other public sources)
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-30 (twice): the tool should research a company automatically from open-source information: its official website, its social media (LinkedIn, Instagram, X ...), online posts that mention the company, and other open sources |
| Original requirement | PRD hard rules: research reads the company's OWN website only (robots.txt first, at most 10 pages, 1 request per second, Firecrawl `/scrape` basic proxy); no automated LinkedIn; company level only, no personal data (§5.6, FR-RES-1 to 8, safety scan S1 to S13) |
| Conflict | Reading LinkedIn, Instagram and X pages automatically breaks the PRD rule, and the platforms' own terms forbid automated reading of their pages (account blocks, legal risk for the business). Firecrawl's terms also bar using the service for unlawful or privacy-violating purposes (5.d.10, 5.d.15). Posts by individuals are personal data |
| Proposed change (recommended: Phase 1) | Keep the website research as is and ADD, per company, a second research source made of PUBLIC SEARCH SNIPPETS (the Firecrawl search already approved for discovery, D-15): (1) the company's social links found on its own website (links only); (2) the company's public social PAGES as the search engine shows them (LinkedIn company pages, Instagram and X company handles): title and snippet only, never the platform pages themselves, never personal profiles (`linkedin.com/in/`, personal handles are dropped); (3) news, press, blog and public-register mentions of the company (snippets). Each finding keeps its source URL and a quoted snippet, is labelled by source type (OWN_WEBSITE, PUBLIC_SEARCH_SNIPPET), is checked in code like today, and feeds the same evidence, scoring and drafting. No login, no scraping of any platform, no personal data, a per-company search cap. |
| Phase 2 (optional) | Official APIs where they exist (the platforms give access to your OWN accounts or need paid partner approval, so they will not cover other companies' pages) |
| Phase 3 (not recommended) | Direct automated reading of the social platforms. Needs this CR rewritten, a legal review and the owner's written acceptance of the risk (blocked accounts, terms of service, privacy law) |
| Technical impact | `lib/research/` (new source type and snippet fetcher behind the search port, filters for personal profiles), evidence contract (`source_type`), scoring inputs, run log, research UI (sources and their labels), cap per company; mock-first; no new dependency |
| Cost | Firecrawl search: 2 credits per 10 results; about 3 searches per company (social pages, news, register) is roughly 6 credits |
| Dependencies | Region hold for India, UAE and Malaysia (REGION_RULES_UNKNOWN) must be decided first: research does not start for held companies. Owner decision pending |
| Approval status | **PHASE 1 APPROVED** by the owner on 2026-12-01 (P-39). Phase 2 and Phase 3 are not approved; Phase 3 is not offered without a written risk acceptance |


### CR-010: llms.txt fallback when automated reading of a page is stopped
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-12-03: when robots.txt or another block stops automated reading of a company site, use its llms.txt to research the company and to check that it can be contacted. Only in that case. |
| Original requirement | PRD hard rules: robots.txt first; a disallow means zero pages are read (AC12); a block (403/429/401, captcha, login wall) stops the company (AC11). |
| Conflict | Reading something after a robots.txt disallow could look like evasion (prohibited action P4). llms.txt is a file the site publishes on purpose for AI readers, so asking for it is not a workaround, but robots.txt must still be honoured for that exact URL. |
| Change made | New `lib/research/llms.ts`. llms.txt is requested only after the page read was stopped (robots.txt forbids it, or the site blocks automated reading) AND the site's own robots.txt allows the exact URL `/llms.txt`. One plain request with our honest user agent, no redirect followed, text only, 20,000 characters. Not asked when robots.txt disallows everything (`Disallow: /` without an `Allow: /llms.txt`), answers 401/403/5xx, cannot be reached, or after a redirect to another site. Used by the discovery page reader (company search and the contact check) and by the research pipeline (company research). Evidence from it is labelled "seen in their llms.txt file". |
| Effect | Sites that block only some paths or bots, or that publish `Allow: /llms.txt`, now give usable text. Sites with `Disallow: /` for everyone still stay unreadable, on purpose. |
| Approval status | Implemented on the owner's instruction 2026-12-03 inside the robots.txt rule. A request to read a site that disallows /llms.txt as well needs a new CR and a legal view. |

### CR-009: Check which shortlisted companies can be contacted (contact check) and show a Laya estimate (recorded after the fact)
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-12-02: after the company search, check that the shortlisted companies can be contacted; later (2026-12-03) show the result in its own panel and keep companies the check removed re-checkable. Recorded here on 2026-12-04 because the change was built without a CR entry (found by the LYA-GTM-v1 audit). |
| Original requirement | PRD: discovery is company level and contains no AI client (m4b kickoff); contact gathering and the LAYA filter are P2. |
| Change made | `lib/research/discovery/contact.ts` finds, by code, whether a company publishes a contact page, an email or a phone number on its own pages (kinds only, never the address). A button on the shortlist ("Check contact routes") runs it on the existing shortlist, with no new search. `lib/server/laya-client.ts` and `scripts/laya-service.py` add a local Laya estimate (127.0.0.1:8765, `/estimate`, no key, localhost only): the probability that the company is reachable, shown as "N% reachable (model estimate)". It never removes a company. Companies with no route found are removed from the shortlist and can be brought back. |
| Effect | Shortlists show a contact panel and a count. The Laya value is display-only (cut-off 0.5 for the display flag only). |
| Known limits | The Laya service answers one request at a time and the client waits 8 s; the estimate is called once per company inside the discovery time budget; the model card warns about over-confidence. See ERR-CO-036 to ERR-CO-054 in the errors log. |
| Approval status | Implemented on the owner's instruction. Its follow-up, CR-011, is proposed and not approved. |

### CR-011: Model predictions (LYA-GTM-v1 / Laya) in StoolGTM: contract changes before any integration (PROPOSED)
| Field | Value |
|-------|-------|
| Raised by / date | Coordinator, 2026-12-04, from the LYA-GTM-v1 audit (project `D:\lya-gtm-v1`, docs `architecture-audit.md`, `prd-traceability.md`, `optimized-architecture.md`). Owner asked for the recommendations on 2026-12-04. |
| Original requirement | PRD non-goals (lines about opaque or predictive scores): scores must come from cited facts and stay explainable. Provenance labels have no value for a model-predicted value. |
| Conflict | A model decision (ICP fit, intent, opportunity score) is a prediction, not a cited fact. Showing it next to MET / NOT_MET / UNKNOWN counts without a label would present a guess as evidence. |
| Proposed change | (1) Contract PR first, nothing else: a provenance value for model-predicted values (for example `MODEL_ESTIMATE`, shown as "model estimate, not verified") and a decision-log table (model version, calibration id, inputs hash, outputs, human override). (2) Only after that: a port in `lib/research/` with a mock default, off by default, loopback only, called from a Next.js server route (cloud Edge Functions cannot reach loopback), starting in shadow mode; a failure means "no decision", never a pass. (3) A model opportunity score stays advisory and always shows its components; it never gates, removes or ranks a company on its own. Suppression, opt-outs and exclusions stay deterministic hard gates. |
| Not changed | No integration is started by this CR. The current Laya estimate (CR-009) stays as it is. |
| Dependencies | The LYA-GTM-v1 project must first show measured results on its own benchmark (it has trained nothing yet; the machine has 4 GB VRAM, 7.6 GB RAM). Owner decision on the PRD wording about predictive scores. |
| Approval status | **PROPOSED. Not approved.** Decision needed from the owner on the PRD wording and on starting the contract PR. |
