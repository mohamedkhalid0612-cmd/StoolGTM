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
