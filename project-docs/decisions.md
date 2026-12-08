# Decision Register

> Rule: no **blocking** decision is bypassed. Non-blocking decisions may proceed on the recommended option **marked provisional**; if the owner later decides differently, a change request is raised.
> Status values: OPEN · DECIDED · PROVISIONAL (building on the recommendation until decided)

## Open decisions

| ID | Area | Question | Context | Recommended | Alternatives | Trade-offs | Impact | Blocking | Owner's decision | Status |
|----|------|----------|---------|-------------|--------------|------------|--------|----------|------------------|--------|
| D-06 ✅ | Design | Provide the approved UI design prompt (**received 2026-11-23**, see `design-direction.md`) | Reference image received (style only); no prompt yet | A prompt describing the app screens (PRD §6.4: approval view, company detail, import, lists, queue) in the reference's style | — | — | All screens | **Yes: M1** | — | OPEN |
| D-07 | Brand | Product name and logo | PRD has no product name | Owner supplies name + SVG logo (light/dark) | Keep working name "GTM Research Agent" for now | A working name may need renaming later | App shell, titles, emails | **Yes: M1 shell** | — | OPEN |
| D-08 | Repo | GitHub repository URL | Owner is creating the repo | Private repo; `main` protected; required CI checks | — | — | Sessions, PRs, CI | **Yes: M0 push** | — | OPEN |
| D-09 ✅ | Process | Who merges PRs (**decided: coordinator merges**) | Five sessions open PRs | Coordinator merges after CI passes and review; owner approves each milestone Green Gate | Owner merges every PR | Owner-merges is slower but gives full control | Speed | No | — | OPEN |
| D-10 | Integration | Invitation email provider | FR-ORG-2 needs invitations; PRD names none | Supabase built-in email for dev; Resend for the pilot | Postmark; Supabase only (rate-limited) | Built-in is free but limited | M1 invites | No (dev uses built-in) | — | OPEN |
| D-11 ✅ | Frontend | UI kit and font (**decided by the UI prompt: Tailwind, Framer Motion, Lucide, Inter**) | PRD v2 names none | Tailwind CSS + shadcn/ui; a free font closest to the reference, approved by owner | Plain Tailwind; another kit | shadcn/ui speeds accessible components | All screens | **Yes: M1 design system** | — | OPEN |
| D-12 | Tooling | Package manager | Not specified | npm (ships with Node) | pnpm | pnpm faster but one more tool | Lockfile | No (npm provisional) | — | PROVISIONAL |
| D-13 | Schedule | Re-baseline the timeline | PRD dates are out of date; ~6 working days left | Keep M0–M7 order; treat M6–M7 as stretch past 2026-11-30 if needed | Extend the sprint | — | Scope delivered by Day 10 | No | — | OPEN |
| D-14 | Data | Supabase hosting region | GDPR: UK/EU prospects | EU region (e.g. Frankfurt) or UK if available | US region | Latency vs data location | Privacy | Before staging (M7) | — | OPEN |
| D-15 | Product | Where lead discovery gets candidate companies (CR-006) | PRD D7 open | Web search API queried from the verified ICP (industry plus country), company sites only; a public company register as optional second source later | Bought contact database (not recommended: PRD §5.6 bought lists, personal data) | Search provider terms and cost; thin results | CR-006 | **Yes** (owner) | Before the real provider is built | **Decided 2026-11-30: Firecrawl search API (see P-34)** |
| D-16 | Product | Does the client confirm the shortlist before research starts (CR-006) | Credit use and accountability | Yes, client confirms | Research starts automatically on the top N | Faster but spends credits on unchecked companies | CR-006 | **Yes** (owner) | Before M4b UI | **Decided 2026-11-30: recommendation (P-35)** |
| D-17 | Product | Default shortlist size and daily discovery cap (CR-006) | Cost control | N = 25, 3 discovery runs per organization per day | Other numbers | Cost versus reach | CR-006 | **Yes** (owner) | Before M4b build | **Decided 2026-11-30: recommendation (P-35)** |
| D-18 | Schedule | Re-baseline given M4c and M4d before M4b (CR-007) | Target 2026-11-30 | Treat M5 to M7 as after 2026-11-30 | Cut scope | Dates | CR-007 | **Yes** (owner) | Before M4c starts | **Decided 2026-11-30: recommendation (P-35)** |
| D-19 | Product | Which uploads M4c accepts (CR-007) | Personal data in documents | Pasted text and text or PDF files, up to 5 files of 2 MB, text extracted, file discarded | No uploads | Less input for the ICP | CR-007 | **Yes** (owner) | Before M4c UI | **Decided 2026-11-30: recommendation (P-35)** |
| AN-09 | Hosting | Which Hugging Face account/Space ("existing server") | Spaces sleep when idle | Docker Space for staging; decide pilot host after M7 (PRD D-04) | Another always-on host | — | M7 | Before M7 | — | OPEN |

## Founder decisions carried from PRD v2.2 §12.1

| ID | Question | Recommended | Blocking | Status |
|----|----------|-------------|----------|--------|
| F1 | Enable email send-after-approval | Keep off; revisit after pilot + security review | No (P1) | OPEN |
| F2 | Approve scope and priorities | Approve | No: building provisionally | PROVISIONAL |
| F3 | Approve prohibited actions | Approve | No: building provisionally | PROVISIONAL |
| F4 | Enable Companies House (P1) | Yes, after terms review | No (P1) | OPEN |
| F5 | Germany: consent confirmation or block | Consent confirmation | Before M5 | PROVISIONAL |
| F6 | Retention periods | Approve; legal review later | No | PROVISIONAL |
| F7 | Cap defaults | Approve for pilot | Before M6 | PROVISIONAL |
| F8 | Self-approval with Reviewer role | Allow and log | Before M5 | PROVISIONAL |
| F9 | Keep P2 items deferred | Keep | No | PROVISIONAL |
| D-01 | Company Claude Console account + spending limit | Yes, $50/month | Real AI tests (M4) | OPEN |
| D-02 | Supabase, Firecrawl, Hugging Face accounts | Yes, free tiers first | Real tests (M3), staging (M7) | OPEN |
| D-04 | Pilot hosting | Space for staging; decide after M7 | Before pilot | OPEN |
| D-05 | Customer interviews | Yes, 5–8 | No | OPEN |

## Decided

| ID | Decision | Date | By |
|----|----------|------|----|
| P-01 | Reference image used for **visual style only**: no Nexify name, logos, customer logos, photos or feature claims | 2026-11-23 | Owner |
| P-02 | Owner creates a GitHub repository; coordinator initialises and pushes | 2026-11-23 | Owner |
| P-03 | Milestone 0 (docs, repo, scaffold, CI, contracts, schema draft, spikes; no UI) may run before the UI gate | 2026-11-23 | Owner |
| P-04 | Five workstreams (FE, BE, AI pipeline, Security, QA) under one coordinator | 2026-11-23 | Owner |
| P-05 | Developer's flowchart (W1–W13) is the main workflow; priorities follow the Day 3 brief | 2026-11-20 | Owner |
| P-06 | Stack: TypeScript; Next.js; Supabase (incl. jobs and email checks); Firecrawl; Claude | 2026-11-20 | Owner |
| P-07 | No automated LinkedIn sending (incl. cookie/session replay); human copy-and-send | 2026-11-20 | Recorded (LinkedIn User Agreement) |
| P-08 | Keep PRD requirement IDs; add `REQ-` IDs only for unnumbered items (AN-16) | 2026-11-23 | Coordinator (engineering) |
| P-09 | One canonical email regex in `lib/contracts`, used by Zod and the DB CHECK (AN-10) | 2026-11-23 | Coordinator (engineering) |
| P-10 | GitHub repository: `https://github.com/mohamedkhalid0612-cmd/StoolGTM` (D-08 closed). To be made **private** before the first push | 2026-11-23 | Owner |
| P-11 | Product name: **StoolGTM** (D-07 partly closed; logo still required before M1) | 2026-11-23 | Owner |
| P-12 | Commits use the owner's GitHub private (noreply) email, not a personal or work address | 2026-11-23 | Owner |
| P-14 | Build the app first, then the landing page as milestone M1b (CR-002) | 2026-11-23 | Owner |
| P-15 | Landing copy rewritten to describe what StoolGTM really does; no claims of enrichment, verified emails, automated or LinkedIn outreach, sequences | 2026-11-23 | Owner |
| P-16 | Stats, testimonials and logos only as clearly labelled placeholders | 2026-11-23 | Owner |
| P-17 | Frontend stack: Tailwind CSS, Framer Motion, Lucide React, Inter | 2026-11-23 | Owner (UI prompt) |
| P-29 | Owner instruction 2026-11-25 (CR-006): new flow ICP → discover leads → filter best matches (client confirms) → research → rest of the PRD flow. Company level only; no personal data or contact gathering. Build as new milestone M4b after the M4 gate. Open: D-15 source, D-16 confirmation step, D-17 numbers | 2026-11-25 | Owner |
| P-30 | Owner instruction 2026-11-26 (CR-007): deeper ICP and a three-offer step before lead generation. Owner choices: verified only (no AI hypotheses in the ICP), staged, built before M4b. New milestones M4c (ICP depth) and M4d (offers and selection) | 2026-11-26 | Owner |
| P-31 | Owner approved the M4 Green Gate (🟡) on 2026-11-26 and the start of M4c (deeper ICP, CR-007), same working model: coordinator plus five parallel sessions. Open items carried: M4-I1 (paid API extraction), M4-I2 (injection flag false alarms), M4-I5, M4-I6, M4-I7 (grants migration, needs the owner's yes) | 2026-11-26 | Owner |
| P-32 | Owner approved the M4c Green Gate (🟡) on 2026-11-26. Carried open: M4c-I1 (PDF upload), M4c-I8 (weaker tests), M4-I1 (paid API extraction), M4-I2 (injection flag false alarms), M4-I5 (manual keyboard, screen-reader and small-screen checks), M4-I6 (CI does not run live suites). Next in CR-007: M4d (offers and selection), then M4b (discovery); M4d not started | 2026-11-26 | Owner |
| P-33 | Owner approved the M4d Green Gate (🟡) on 2026-11-30 after the audit. Carried open: M4d-I1 (text guard limits), M4d-I3 (UI tests, keyboard and screen-reader pass), M4d-I7 (guard residuals), M4d-I8 (rare races), plus the earlier carried items. Next in CR-007: M4b (lead discovery) only when the owner says start; decisions D-15 to D-19 still open | 2026-11-30 | Owner |
| P-34 | Owner decided D-15 on 2026-11-30: lead discovery uses the Firecrawl search API (same vendor and key as research). Conditions I will check before connecting the real provider: Firecrawl search terms and cost per query, that the PRD limits written for `/scrape` (basic proxy only, robots, domain checks, 1 request per second) are applied to search too, and results kept to company websites only (no personal data). Mock-first build still applies. M4b is NOT started; waits for the owner's start instruction | 2026-11-30 | Owner |
| P-35 | Owner decided on 2026-11-30, all as recommended: D-16 client confirms the shortlist before research; D-17 shortlist N = 25 and 3 discovery runs per organization per day; D-18 M5 to M7 move to after 2026-11-30; D-19 uploads as in the PRD: pasted text plus text and PDF files, up to 5 files of 2 MB, text extracted and the file discarded. Consequence for D-19: the M4c upload built so far (text, .txt and .md, 20,000 characters) is smaller, so PDF and the 2 MB limit become a work item (M4c-I1) before M4b relies on it | 2026-11-30 | Owner |
| P-36 | Owner request 2026-11-30: select up to TWO offers (not exactly one). Chosen: one or two (recommended option). The selection is sent as a whole and replaces the earlier one; two rows written with one shared time form one selection (no migration); `LeadGenContext` keeps `offer` (the first, in the order of the kinds) and adds `offers` (every selected offer); discovery uses the ICP criteria, so it is unchanged. A third selection is refused; one must be removed first. M4d gate stays approved; this is a small change after it | 2026-11-30 | Owner |
| P-37 | Owner requests 2026-11-30 after the M4b gate was prepared: (1) real company search switched on (Firecrawl search; terms and cost checked: 2 credits per 10 results, 4 per search of ours, at most 12 searches and 48 credits per organization per day; clause 5.d.1 of Firecrawl's terms restricts commercial use except as authorized, a business decision to confirm before real clients); (2) the owner must choose ONE niche on the ICP page before offers and search (from verified industries or typed, From you); (3) buying signals moved from the ICP page to the Find companies step and belong to each search run (ranking, never a filter); (4) ICP page: company size input when the site does not state it, no exclusions or roles cards, empty optional sections hidden. Scoring (M4) still reads signals from the ICP, so it scores without signals until the owner decides otherwise | 2026-11-30 | Owner |
| P-38 | Owner asked 2026-11-30 to raise the daily company-search cap from 3 to 10 runs per organization per 24 hours while the search is being tuned (D-17 changed; worst case about 160 Firecrawl credits a day at 4 credits per search, up to 4 searches per run). To be lowered again once the results are good | 2026-11-30 | Owner |
| P-39 | Owner decisions 2026-12-01: (1) the M4b Green Gate is APPROVED (🟡); (2) CR-008 Phase 1 (open-source research: social links from the company website, public search snippets of company social pages, news and registers; no scraping of any platform, no personal profiles) is APPROVED to build; Phase 2 and 3 are not; (3) India, the UAE and Malaysia are added as reviewed regions in `KNOWN_REGIONS` (companies there are no longer held); (4) the 11 companies held for REGION_RULES_UNKNOWN were released (holds closed, status IMPORTED, `HOLD_RELEASED` audit events written). Carried open: M4b-I1 to I4, the Firecrawl commercial-use clause (5.d.1) to confirm before real clients | 2026-12-01 | Owner |
| P-40 | Owner asked 2026-12-03 (hit the limit while tuning the search) to raise the daily company-search cap from 10 to 25 runs per organization per 24 hours (`DISCOVERY_RUNS_PER_DAY = 25`). To be lowered again once the result quality is settled. Recorded 2026-12-04. | Coordinator |
| P-41 | CR-012 gate G1 (2026-12-03): the owner chose palette **B "Deep Teal & Jade"** for the redesign. Brand `#0B474D`, accent jade `#3FBFA0` (a fill only, never text on white), canvas `#E6EFEE`, links `#0C676E`; the full token list and measured contrast are in `design-direction.md` §2. No colour from the reference screenshots is reused | 2026-12-03 | Owner |
| P-42 | CR-012 gate G2 (2026-12-03): the recreated elements are approved with the owner's choices: **R2** cards 24 px corners and 24 px padding; **N2** the bell shows a count (name "Notifications, N unread"); the avatar menu shows organisation, email, roles, Members (admins only) and Sign out; **T1** no round button beside the page title; **S1** the AI box has three preset buttons and a free question of up to 300 characters, no "/" commands; **W2** content up to 90 rem (1,440 px); **M1 + M2** nav pill slide 0.25 s and KPI count-up 0.6 s, both off when the user asks for reduced motion. Also approved with the board: token `focus-dark #FFFFFF`, 14 px corners on buttons, header pills and the date range, a 44 × 44 px touch area for every control, change chips with a shape plus words, "Show as table" and a spoken summary on every chart | 2026-12-03 | Owner |
| P-43 | CR-012 gate G3 (2026-12-08): the owner approved all 12 page boards and **every choice as drawn** (the recommended option on each board). The list is in `cr012-page-choices.md`. The approval message counted 191 choices; the boards hold **195**. A list script missed four that are drawn on the boards: Companies W2 (badge explanations), Find companies Q1 (two meanings of "searches"), S1 (where a new search starts) and M1 (phone card for a shortlisted company). They are listed for the owner's explicit confirmation at G4. Example: "Add companies" in the Home and Companies headers opens the Import page (Companies choice A1). Next: gate G4, the CR-012 text and its open decisions | 2026-12-08 | Owner |
| P-28 | Owner instruction 2026-11-25 (CR-005): the automatic ICP contains only verified facts (exact quote found in code), no AI guesses; industries and countries are narrowed in code to the 3 most mentioned; employee range, signals and exclusions appear only when the site states them. | Owner | 2026-11-25 |
| P-27 | Milestone 4 started 2026-11-25 (follows the M3 approval, P-26). Design: scoring is plain code (`computeScore`), the AI only extracts facts; development extraction is one Claude Code queue task per run, awaited inside the in-process runner; production extraction through the API stays built-but-unrun until the owner approves paid use and supplies the key. | Coordinator | 2026-11-25 |
| P-26 | Owner approved the M3 Green Gate (🟡) on 2026-11-25, and approved the migration that moves `pg_net` to the `extensions` schema. Deploying the `research-company` Edge Function and creating its Vault secrets still need a separate yes (M3-I1). | Owner | 2026-11-25 |
| P-25 | Owner approved the M2 Green Gate (🟡) and the start of Milestone 3 on 2026-11-24, same working model (coordinator plus five parallel sessions). M3 has no AI step: extraction and scoring are M4. Applying M3 migrations and deploying the Edge Function need the owner's yes (P-21 does not cover them). | Owner | 2026-11-24 |
| P-24 | Owner approved the M1 Green Gate (🟡) and the start of Milestone 2 on 2026-11-24, with the same working model: coordinator plus parallel sessions for backend, frontend, security, AI and QA. | Owner | 2026-11-24 |
| P-23 | Owner instruction 2026-11-24 (CR-004): during development the AI step runs through Claude Code and a local file task queue (`AI_PROVIDER=claude-code`, never in production); production uses the paid API (`anthropic`) only after owner approval. No paid API calls are enabled. | Owner | 2026-11-24 |
| P-22 | Owner instruction 2026-11-24 (CR-003): the ICP is created automatically from the client's website; no ICP form is required. Founder decision F9 (AI-suggested ICP) is provisional until signed. The migration for this change is NOT covered by standing consent P-21 and is applied to the dev project only after the owner says yes. | Owner / coordinator | 2026-11-24 |
| P-21 | Standing consent (2026-11-23): the coordinator may apply **reviewed, merged** M1 migrations to the Supabase **dev project** (dry run first, in order, forward-only, never reset/drop) and run live tests that create and delete `test_` organizations and users. Staging and production are NOT covered; every later milestone needs this consent renewed or confirmed | 2026-11-23 | Owner |
| P-20 | Owner permission given 2026-11-23: start Milestone 1 when the GitHub token is fixed and CI passes; coordinator merges PRs (D-09) | 2026-11-23 | Owner |
| P-19 | App shell uses a plain text wordmark "StoolGTM" (Inter) until the owner supplies a logo (closes DQ-01; AS-04 still open, non-blocking) | 2026-11-23 | Owner |
| P-18 | Cloud dev project is in Tokyo (ap-northeast-1): acceptable for development only; staging/production region decided under D-14 (EU recommended) | 2026-11-23 | Coordinator (recorded) |
| P-13 | Supabase cloud project connected with the new publishable/secret keys; verified 2026-11-23 (auth 200, database API 200, fake key 401) | 2026-11-23 | Coordinator (verified) |

## Assumptions recorded (not decisions; challenge any)

- English-only interface in the MVP (AN-17).
- No SEO work: the app is behind login (AN-17).
- FR-CAP-5 deletion after 30 days is a manual runbook in the MVP; an automated job is P1 (AN-14).
