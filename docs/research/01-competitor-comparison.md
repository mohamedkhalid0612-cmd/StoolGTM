# Competitor Comparison: B2B Research, Enrichment & AI Outreach Tools

> **Project:** AI GTM Research & Outreach Preparation Agent
> **Author:** Mohamed Khalid M F
> **Date:** 2026-11-10 (v1) · **Revised:** 2026-11-11 (v2)
> **Phase:** Day 1 — Research
> **Status:** Draft v2 — awaiting mentor review

---

## How to Read the Citations

- Every fact has a **full URL** and an **access date**.
- **Primary** = the vendor's own pricing page, help center or docs. **Secondary** = a review site or third-party blog. Primary sources win when they disagree.
- **Verification level:** v2 sources were found on 2026-11-11 through web search, and the facts come from the search engine's extract of each page. The pages were **not opened and read in full**, and no product was used hands-on. Open each URL before citing it outside the team.
- Claims marked **(v1, not re-verified)** come from the Day 1 draft. They were not re-checked today.

---

## Evaluation Criteria

| Dimension | Why It Matters |
|-----------|---------------|
| **Company research depth** | Does it produce source-linked research, or only firmographic fields? |
| **Data sourcing transparency** | Can the user trace where each data point came from? |
| **Human review before send** | Can a person review and approve each message before it is sent? |
| **Evidence-linked approval** | When a draft is approved, is the research that justified it attached and logged? |
| **Duplicate detection** | Does it stop the same company being contacted twice? |
| **Privacy/compliance posture** | How does it handle GDPR/PECR, data sourcing and unsolicited sends? |
| **Pricing for a 5-person agency** | Is it affordable for the ICP? |

> **Correction from v1:** v1 said *none* of the four competitors offered human approval before sending. That was **wrong**. Apollo, Lemlist and Instantly all document some form of manual review (details below). The real gap is narrower: **approval linked to cited evidence, plus an audit trail**. Sections and the matrix below are updated.

---

## Competitor 1: Apollo.io

| Attribute | Detail | Source |
|-----------|--------|--------|
| **Category** | B2B contact database + sales engagement: search, enrichment, email sequences, dialer, Chrome extension, CRM sync, AI assistant, MCP. Claims 240M contacts and 30M companies, 600,000+ companies using it, 4.7/5 from 9,690 reviews, "GDPR Compliant" (all vendor claims) | Primary [25] |
| **Pricing (live page)** | Free $0; Basic $49/user/mo; Professional $99/user/mo (monthly billing); Custom/Enterprise: contact sales. **No "Organization" plan listed.** Prices taken from structured data in the page source; visible price cards load separately — confirm in a browser | Primary [25] |
| **Pricing (older Apollo blog)** | Basic $49, Professional $79, Organization $119/user/mo (3-user min), annual billing. The $79 vs $99 gap may be annual vs monthly billing; the Organization plan appears to have been replaced by Custom | Apollo-owned blog [1] — superseded by [25] |
| **Credit rules** | Credits pooled across the team, granted each billing cycle, **expire unused** (no rollover). Add-on credits renew automatically until removed. **All seats must be on the same plan.** Downgrades take effect immediately with no refund | Primary [25] |
| **Email warmup** | ✅ Email warmup, domains and mailboxes are available, paid for with credits | Primary [25] |
| **Human review before send** | ✅ **Yes, per message.** A sequence can include *manual email* steps. Apollo does not send these automatically; the rep opens, edits and sends each one as a task | Primary [2], [3] |
| **Evidence-linked approval** | ❌ Not found. A third-party analysis notes Apollo does not publicly document a two-person reviewer/sender workflow | Secondary [4] |
| **Pre-send quality checks** | Apollo's own guide tells users to check recipient, mailbox, subject, contact accuracy and that variables are filled. Apollo will not send until required variables are populated | Primary [5] |
| **Data quality** | Reviews report "inaccurate data" as the most common G2 complaint. Reported bounce rates vary widely (anecdotal) | Secondary [6], [7] |
| **Research depth** | Firmographic/intent fields; "AI research" on Professional — depth not verified | [1] |

**Gap for our product:** Apollo lets a rep send emails one by one, but the review step is a **send task**, not an **evidence review**. Nothing ties the draft to the research that justified it, and there is no documented reviewer/approver separation.

**Complement, not only rival:** many in our ICP already use Apollo's free plan. An agency could find companies in Apollo, export a CSV, and import it into our product for research, scoring and approval. This positions us as the research-and-approval layer before sending.

---

## Competitor 2: Clay

| Attribute | Detail | Source |
|-----------|--------|--------|
| **Category** | Spreadsheet-style enrichment platform with an AI web-research agent (Claygent) | Primary [8] |
| **Pricing** | Free tier; Launch from $185/mo (2,500 data credits, 15,000 actions/mo; ~$167/mo billed annually); Growth from $495/mo (6,000 data credits, 40,000 actions/mo). Unused credits roll over up to 2× | Primary [9], [10]. Note: Clay's own pages disagree (one section shows 3K credits for Launch) — check live page |
| **Research depth** | **Strongest of the four.** Claygent visits live web pages per row and returns the field asked for. Clay says it can also return the sources it used, *if the user asks for them in the prompt* | Primary [8], [11] |
| **Human review before send** | Not evaluated — Clay is mainly an enrichment tool; its sequencing features were not checked today | — |
| **Usability for small teams** | G2 reviewers describe a steep learning curve ("closer to light engineering"), credits running out quickly (failed lookups still consume credits), and higher cost for small teams | Secondary (user reviews) [12] |
| **Privacy posture** | Results are stored in the user's table; Claygent can't access paywalled or login-protected pages | Primary [13], [14] |

**Gap for our product:** Clay can do source-linked research, but only if a skilled user builds the prompts and tables. Our opportunity is to make cited research the **default output**, not something an expert has to configure, at a lower and more predictable price.

---

## Competitor 3: Instantly.ai

| Attribute | Detail | Source |
|-----------|--------|--------|
| **Category** | Cold-email sending infrastructure + lead database (Lead Finder) | Primary [15] |
| **Pricing** | Outreach: Growth $47/mo (5,000 emails, 1,000 contacts), Hypergrowth $97/mo, Light Speed $358/mo. Lead Finder credits sold separately (e.g., Growth $47/mo for 1,500 credits). Not priced per seat | Primary [15]. Instantly's blog posts show different (older) numbers — the pricing page wins |
| **Warmup** | Unlimited email accounts and warmup included on every Outreach tier | Primary [15] |
| **Human review before send** | ⚠️ **Partly.** The *AI Reply Agent* has a Human-in-the-Loop mode where AI-drafted **replies** wait for approval (in Unibox or Slack). This is for replies, not first-touch outreach. Its alternative "Autopilot" mode sends without approval | Vendor marketing [16] — no help-center page found |
| **Research depth** | Minimal — focused on contacts and deliverability | v1, not re-verified |

**Gap for our product:** Instantly is built for sending at volume. It has human approval only for AI replies, not for first messages. We cover the step before Instantly: deciding *who* to contact and *why*.

---

## Competitor 4: Lemlist

| Attribute | Detail | Source |
|-----------|--------|--------|
| **Category** | Multichannel sales engagement: email, LinkedIn (visits, invites, messages, voice notes, InMail), calls, SMS, WhatsApp. 650M+ lead database with email/phone finder. Claims 20,000+ sales teams; G2 4.6 from 2,240+ reviews (vendor claims) | Primary [26] |
| **Pricing (live page)** | Email $69/mo ($55 yearly) — **unlimited users**, 50,000 emails/mo. Multichannel $109/user/mo ($87 yearly). Enterprise custom. Add-ons: enrichment $20/mo for 2,000 credits; intent signals $29/mo for 100 signals. 14-day trial with 200 credits | Primary [26], [17] |
| **Credits** | Charged only for successful results; unused credits roll over while subscribed | Primary [26] |
| **AI research** | ⚠️ Lists "AI account & contact research", AI web-search enrichment and intent-signal agents. **lemAgent** (AI assistant, all plans) builds the strategy, finds leads and writes every message from a chat. **No mention of cited sources found** | Primary [26], [27], [28] |
| **Human review before send** | ✅ **Three layers:** (1) leads wait in "To launch" until manually launched [19]; (2) steps can be marked *manual*, so the user edits each email before sending [18]; (3) lemAgent asks the user to **Validate** the strategy, the sequence and the messages before creating a campaign — "Nothing launches without your approval" [27], [28] | Primary |
| **Evidence-linked approval** | ❌ lemAgent approval covers the campaign plan and message templates, not each personalized message with its supporting evidence | Primary [28] |
| **Reviewer roles / audit** | ⚠️ "Roles & permissions management", custom roles (Enterprise), "Activity logs" and "Campaign review" appear in the feature table; which plan includes what was not confirmed | Primary [26] |
| **Warmup / deliverability** | ✅ lemwarm warmup and deliverability protection included in all plans; inbox rotation, rotating IPs | Primary [26] |
| **Gotchas found** | A step changed to manual *after* launch keeps sending automatically [18]. Auto-launch skips manual lead review | Primary [18] |

**Gap for our product:** lemlist is now the **closest competitor on approval**: it combines AI research with human validation, at $69/mo for unlimited users. But its review covers the **campaign plan and copy**, not **evidence**. The reviewer cannot see which researched fact supports each sentence, and approval can be bypassed (auto-launch). Our advantage must be **evidence quality and traceability**, plus an approval step that cannot be skipped because our product never sends.

---

## Competitor 5: PumpGTM (added v2.1 — AI SDR category)

Added because it is the clearest example of the **AI SDR** category: tools that find buyers *and* contact them automatically. It targets founders (our secondary ICP) and at least one agency is shown as a customer [21].

| Attribute | Detail | Source |
|-----------|--------|--------|
| **Category** | AI outbound / AI SDR: finds leads and runs automated outreach on LinkedIn, X and email from the user's own accounts. Can be driven from Claude, ChatGPT or Cursor via MCP | Primary [20], [21] |
| **Pricing** | Starter $75/mo per LinkedIn account (reach up to 1,000 people/mo; 20% off yearly; 7-day trial with card). Enterprise custom (5+ seats). Optional one-time services: guided setup $1,740, Done For You $8,940, dedicated GTM engineer $16,870 (90 days). Inboxes and domains extra | Primary [22] |
| **Lead sourcing** | Learns from the user's existing customers, then pulls leads from a "waterfall" of Apollo, Exa, People Data Labs, ZoomInfo and Sales Navigator. Claims 2B+ contacts incl. work emails and phone numbers | Primary [20], [21] |
| **Human review before send** | ⚠️ **Unclear.** The homepage mentions "the same approval step" without saying what is approved. Sequences run automatically once set up; AI-drafted replies can be sent in one click **or auto-sent** | Primary [20], [21] |
| **Evidence-linked approval** | ❌ Not found | — |
| **Platform-detection workaround** | Each account runs behind a **residential proxy in the user's city**, at randomized times, with slow warm-up, so that LinkedIn "reads it as a real person". The CEO says his own account was restricted twice before this setup | Primary [20], [21] |
| **Independent reviews** | Thin: Software Advice shows 3 reviews; no independent evidence of results found. Testimonials on the site are vendor-selected | Secondary [23], [24] |

**Gap for our product:** PumpGTM optimizes for booking meetings on autopilot. It relies on bulk personal contact data and LinkedIn/X automation designed to avoid platform detection, which are **all deliberate exclusions** for us. It does not show cited evidence for why a lead was chosen. Our positioning against it: **safe and explainable** (no account-ban risk, no bulk personal data, a human approves every message) versus **fast and automatic**.

**Threat level: Medium.** It is cheap ($75/mo), easy to start and appeals to busy founders. Our product must show clear value from approval and evidence, or founders will choose autopilot.

---

## Comparative Matrix (v2.1)

Legend: ✅ documented · ⚠️ partial / conditional · ❌ not found in docs reviewed · — not evaluated

| Capability | Apollo | Clay | Instantly | Lemlist | PumpGTM | **Our Product (Target)** |
|-----------|--------|------|-----------|---------|---------|-------------------------|
| Source-linked company research | ⚠️ "AI research", unverified | ⚠️ If prompted | ❌ | ⚠️ AI research, no citations found | ❌ Signals, no citations found | ✅ Default output |
| Human review before first-touch send | ✅ Manual steps | — | ❌ (replies only) | ✅ Manual launch + manual steps + lemAgent validation | ⚠️ "Approval step" undefined | ✅ Mandatory approval queue |
| Approval linked to cited evidence | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ Core feature |
| Separate reviewer/approver roles | ❌ | — | ⚠️ Slack approval of replies | ⚠️ Roles & permissions; plan unclear | ❌ | ✅ Target |
| Audit log of research + decisions | ❌ | ❌ | ❌ | ⚠️ "Activity logs"; scope unclear | ❌ | ✅ Core feature |
| Automated sending | ✅ | — | ✅ | ✅ | ✅ incl. auto-reply option | ❌ Deliberate exclusion |
| LinkedIn/X automation | — | — | — | ✅ LinkedIn, SMS, WhatsApp | ✅ via residential proxies | ❌ Deliberate exclusion |
| Email warmup | ✅ (credits) | — | ✅ | ✅ lemwarm, all plans | ✅ (account ramp-up) | ❌ Deliberate exclusion |
| Est. cost, 5-person agency (cheapest relevant plan) | $245/mo (5 × Basic) | $185/mo (Launch) | $94/mo (Outreach + Lead Finder Growth) | $69/mo (Email plan) | $75/mo (1 LinkedIn account); $375/mo for 5 | Target: lower than Clay |

"❌ not found" means we did not find it in the public documentation reviewed. It does **not** prove the feature doesn't exist (see assumption C3).

---

## Key Strategic Insights (revised)

1. **Human review exists; evidence review does not.** Competitors let users approve or edit a message, and lemlist now combines AI research with step-by-step human validation. None we found lets the reviewer see *the cited facts behind each claim* in the draft. "AI + human approval" is becoming standard, so **our advantage must be evidence quality and traceability**, not approval alone.
2. **Research is an expert feature, not the default.** Clay can produce sourced research, but users describe it as needing engineering-like effort. Our product can make it the default.
3. **The pre-outreach stage is still underserved.** Choosing accounts, researching, scoring and de-duplicating happen before any sequencer is used.
4. **Price is not our main advantage.** v1 said competitors were expensive. In fact Lemlist ($69) and Instantly ($94) are cheaper than we assumed. Our case must rest on **quality and safety of research**, not on price.
5. **AI SDRs are the opposite of our approach and a real alternative for founders.** PumpGTM shows the pull of "it books meetings for you". Our answer is the risks it carries: account restrictions, bulk personal data, and messages sent without review.

---

## Cross-Competitor Analysis: Common Pros, Common Cons, and Our Response

Synthesized from the five profiles above (Apollo, Clay, Instantly, lemlist, PumpGTM). Each row draws on the sources cited in those profiles; nothing here adds new facts.

### Common pros (what competitors do well)

| # | Common strength | Who has it | What we learn |
|---|----------------|-----------|---------------|
| P1 | **Fast to start:** free plan or trial, results on day one | All five | Onboarding must be just as quick |
| P2 | **All in one place:** find, enrich, write and send | Apollo, lemlist, PumpGTM, Instantly | Users dislike switching tools; we need smooth CSV import/export |
| P3 | **Large data access:** hundreds of millions of contacts | Apollo [25], lemlist [26], PumpGTM [20], Instantly, Clay (via providers) | We won't compete on size; we compete on **quality** |
| P4 | **AI built in:** assistants, AI research, AI writing | All five | AI alone is no longer a differentiator |
| P5 | **Some human review:** manual steps, launch approval, reply approval | Apollo [2], lemlist [18], [19], [27], Instantly (replies) [16], PumpGTM (unclear) [20] | Approval alone does **not** differentiate us |
| P6 | **Integrations:** CRM, Zapier, API, MCP | All five | Users expect at least CSV in and out |
| P7 | **Cheap entry price:** $47–$75/mo | Instantly [15], lemlist [26], PumpGTM [22] | We can't price much higher without clear extra value |

### Common cons (where competitors fall short)

| # | Common weakness | Evidence | Who |
|---|----------------|----------|-----|
| W1 | **No cited evidence:** AI research does not show where facts came from | No citations found in docs; Clay only when prompted [11] | All five |
| W2 | **Review covers the text, not the reasoning:** the reviewer can't see why a company was chosen or why a sentence is true | Apollo manual steps [2]; lemlist approves plan and templates [28] | All five |
| W3 | **Approval can be skipped:** auto-launch, auto-send, Autopilot | lemlist auto-launch; Instantly Autopilot [16]; PumpGTM auto-reply [21] | All tools that send |
| W4 | **Unreliable contact data:** bounces, outdated roles | Apollo's top G2 complaint [6]; Apollo tells users to verify [5] | Apollo and broker-data users |
| W5 | **Privacy risk sits with the user:** bulk personal data and platform automation | 240M–2B+ contacts [25], [26], [20]; LinkedIn/SMS/WhatsApp automation [26]; residential proxies [20] | Apollo, lemlist, PumpGTM, Instantly |
| W6 | **Built for volume, not judgment:** warmup, inbox rotation, 50,000+ emails/mo | Pricing pages [15], [25], [26] | Apollo, Instantly, lemlist, PumpGTM |
| W7 | **Powerful research needs an expert** | Clay reviews: "closer to light engineering" [12] | Clay especially |
| W8 | **Confusing credits:** expiry, auto-renewing add-ons, paying for failed lookups | Apollo [25]; Clay [12] (lemlist is the exception [26]) | Apollo, Clay |
| W9 | **Weak audit trail:** no clear record of who approved what and why | Not found, or unclear (lemlist "Activity logs" scope unknown [26]) | All five |
| W10 | **Duplicates not handled across campaigns** | Not a highlighted feature in any docs reviewed | All five |

### How our product responds (within the MVP boundary)

| Their weakness | Our improvement | MVP feature | Pain point |
|--------------|-----------------|-------------|------------|
| W1 No cited evidence | Every finding stores **source URL, retrieval date and quoted snippet**; no source → finding not shown | Source-linked research | PP2, PP5 |
| W2 Review covers only text | **Evidence-linked approval queue**: each draft sentence links to the finding it uses; unsupported sentences highlighted | Drafting + approval queue | PP4 |
| W3 Approval can be skipped | **No send function.** Drafts are exported or copied only after approval | Approval queue | PP4 |
| W4 Unreliable data | Company-level research from public information; "last verified" date; stale-record flags; never claim an email is verified without a verified source | Research + CSV import | PP1 |
| W5 Privacy risk | Company records, not harvested personal data; do-not-contact list; sole-trader warning on import; no scraping or platform automation | CSV import + duplicate checks | PP6 |
| W6 Built for volume | **Fit score with per-criterion explanations**: fewer, better accounts | Scoring with explanations | Job 1 |
| W7 Needs an expert | Plain-language **ICP form**; research runs with sensible defaults, no prompt writing | ICP form | PP2 |
| W8 Confusing credits | **Show cost before each research run**; never charge for failed lookups | Run logs | PP3 |
| W9 Weak audit trail | **Full audit log**: who imported, researched, scored, edited, approved or rejected, when, and on what evidence | Audit and run logs | PP4 |
| W10 Duplicates | Duplicate checks on import (same domain, similar name) and across campaigns; "possible existing client" flag | Duplicate checks | A9 |

### Pros we match safely

| Their strength | Our version |
|--------------|-------------|
| Fast to start | ICP form + CSV upload → first researched accounts in minutes |
| Works with other tools | Import CSV exports from Apollo/lemlist; export approved drafts. Work **alongside** them |
| AI built in | AI research and drafting, always cited and always human-approved |
| Cheap entry price | Simple, predictable pricing; decide after interviews (tests A8) |

### Guardrails: competitor features we will not copy

These are **deliberate exclusions** in the project brief. Adding any of them requires an explicit founder decision, not a quiet feature request:

- ❌ Automatic sending or auto-launch
- ❌ Warmup, inbox rotation or residential proxies
- ❌ LinkedIn, X or WhatsApp automation
- ❌ Bulk personal contact databases or scraping

### Positioning statement

> **Competitors help you send more. We help you know *why* you're contacting each company, prove it with sources, and keep a person accountable for every message.**

### Edge cases to carry into the PRD

- A cited source page disappears or changes after research.
- Two sources disagree about the same fact.
- A company has little or no public information.
- A draft contains zero supported claims.
- An imported record matches an existing client or a do-not-contact entry.

---

## Assumptions in This Analysis

| # | Assumption | How to Validate |
|---|-----------|-----------------|
| C1 | The facts above match vendor pages as of 2026-11-11 | Open each URL and read the page in full; re-check monthly |
| C2 | Prices are published list prices, not negotiated deals | Ask for quotes if needed |
| C3 | "Not found in docs" means the feature isn't offered | Hands-on trial of each tool |
| C4 | Clay's research quality is as reviewers describe | Hands-on Clay trial (needs mentor approval to sign up) |
| C5 | Instantly's Human-in-the-Loop mode works as its marketing describes | Find help-center docs or trial |
| C6 | PumpGTM's "approval step" does not cover first-touch messages | Read its docs or help center; trial only with mentor approval, using a test account, never a personal LinkedIn |

---

## Sources (all accessed 2026-11-11 via web search)

1. Apollo — "What Does Apollo's Pricing Actually Include?" https://www.apollo.io/insights/more-information-on-what-they-are-paying-for-in-apollo-plan-detailsusage-walkthrough
2. Apollo Help — "Should I Send a Manual or Auto Email?" https://support.apollo.io/hc/en-us/articles/360000293391-Should-I-Send-a-Manual-or-Auto-Email-
3. Apollo Knowledge Base — "Create a Sequence" https://knowledge.apollo.io/hc/en-us/articles/4409231193101-Create-a-Sequence
4. Apollo Insights — "10-User Apollo Quote: M365 Access & Approve-Before-Send?" https://www.apollo.io/insights/get-an-urgent-apollo-quote-for-10-users-and-confirm-it-requirements-m365-mailbox-scoped-access-approve-before-send-plus-emaillinkedin-outreach-capabilities-vs-overloop
5. Apollo Knowledge Base — "How to Do Cold Emailing Right with Apollo" https://knowledge.apollo.io/hc/en-us/articles/27155524158861-How-to-Do-Cold-Emailing-Right-with-Apollo
6. Salesforge — "Apollo.io Review 2026" (competitor-written; secondary) https://www.salesforge.ai/blog/apollo-io-review
7. Cleanlist — "Apollo.io Review 2026: What Users Report" (competitor-written; secondary) https://www.cleanlist.ai/blog/2026-09-22-apollo-io-review
8. Clay — "How to Use Claygent for AI Prospect Research" https://www.clay.com/guides/how-to-use-claygent-for-prospect-research
9. Clay — Pricing https://www.clay.com/pricing
10. Clay FAQ — "What features are included in the new plans?" https://www.clay.com/faq/what-features-are-included-in-the-new-plans-how-do-i-pick-the-right-plan
11. Clay Blog — "Use Web Scraping to Enrich Your Data" https://www.clay.com/blog/use-web-scraping-to-enrich-your-data
12. G2 — Clay Reviews https://www.g2.com/products/clay-com-clay/reviews
13. Clay Docs — "AI in Clay" https://university.clay.com/docs/ai-in-clay
14. Clay University — "Claygent: AI Web Scraper" https://www.clay.com/university/lesson/claygent-ai-web-scraper-limitless-research
15. Instantly — Pricing https://instantly.ai/pricing.md
16. Instantly — "AI Reply Agent" https://instantly.ai/ai-agents/reply-agent
17. lemlist Help — "lemlist plans: how to choose the right one" http://help.lemlist.com/en/articles/6643849-lemlist-plans-how-to-choose-the-right-one
18. lemlist Help — "Mark steps as manual" http://help.lemlist.com/en/articles/10301600-mark-steps-as-manual
19. lemlist Help — "Manually launch leads" https://help.lemlist.com/en/articles/4452749-manually-launch-leads
20. PumpGTM — Homepage (page read in full) https://pumpgtm.com/
21. PumpGTM — "What is PumpGTM? How it finds leads and runs your outreach" (CEO-written, dated 2026-09-22; page read in full) https://pumpgtm.com/blog/what-is-pumpgtm-how-it-works
22. PumpGTM — Pricing (page read in full) https://pumpgtm.com/pricing
23. Software Advice — PumpGTM listing https://www.softwareadvice.com/product/695272-PumpGTM/
24. Capterra UK — PumpGTM listing https://www.capterra.co.uk/software/1243095/PumpGTM
25. Apollo — Pricing (page read in full, incl. FAQ and embedded plan data) https://www.apollo.io/pricing
26. lemlist — Pricing (page read in full, incl. feature table and FAQ) https://www.lemlist.com/pricing
27. lemlist — "lemAgent" product page (page read in full) https://www.lemlist.com/product/lemagent
28. lemlist Help — "Use lemAgent to prospect, build campaigns, and analyze results" (page read in full) http://help.lemlist.com/en/articles/15347596-use-lemagent-to-prospect-build-campaigns-and-analyze-results

---

## Change Log

| Version | Date | Change |
|---------|------|--------|
| v1 | 2026-11-10 | Initial draft; domain-only citations |
| v2 | 2026-11-11 | Full URLs; primary sources for pricing; **corrected false "no competitor has human approval" claim**; corrected Lemlist 5-person cost ($545 → $69 Email plan); reframed whitespace as evidence-linked approval + audit; removed unverified database-size and ToS claims |
| v2.1 | 2026-11-11 | Added Competitor 5: PumpGTM (AI SDR category), from its homepage, pricing and explainer pages read in full; matrix, insights and assumption C6 updated |
| v2.2 | 2026-11-11 | Apollo updated from its live pricing page: Professional $99 (monthly), Organization plan replaced by Custom/Enterprise, credit rules added, **warmup corrected to ✅**; complement positioning added |
| v2.3 | 2026-11-11 | lemlist updated from its live pricing page and lemAgent pages: AI research, three-layer human review (incl. lemAgent validation), roles/activity logs, warmup ✅, LinkedIn/SMS/WhatsApp automation ✅; identified as closest competitor on approval; insight 1 revised |
| v2.4 | 2026-11-11 | Added cross-competitor analysis: common pros (P1–P7), common cons (W1–W10), our response mapped to MVP features and pain points, guardrails, positioning statement, PRD edge cases |
