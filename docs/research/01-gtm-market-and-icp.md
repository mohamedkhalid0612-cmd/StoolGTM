# GTM Market Research & Ideal Customer Profile

> **Project:** AI GTM Research & Outreach Preparation Agent
> **Author:** Mohamed Khalid M F
> **Date:** 2026-11-10 (v1) · **Revised:** 2026-11-11 (v2)
> **Phase:** Day 1 — Research
> **Status:** Draft v2 — awaiting mentor review

---

## Evidence Strength Key

Each piece of evidence is graded so a reader knows how far to trust it:

| Grade | Meaning | Example |
|-------|---------|---------|
| **A** | Regulator, platform rule, or vendor's own documentation | ICO guidance, Google sender rules, Apollo help center |
| **B** | Aggregated real-user reviews | G2 / TrustRadius reviews |
| **C** | Vendor blog or marketing, often by a company selling a solution | Sales-tool blogs |
| **C\*** | Grade C from v1 with **no full URL recorded** — must be re-sourced before external use | — |

**Verification level:** v2 sources were found through web search on 2026-11-11. Facts come from the search engine's extract of each page; pages were not read in full. **No customer interviews have been conducted.**

---

## 1. Market Context

Outbound prospecting for small B2B agencies is under pressure. Email providers enforce stricter spam limits, privacy law covers named business contacts, and buyers ignore generic AI personalization.

| Force | Evidence | Grade | Source |
|-------|----------|-------|--------|
| Spam-rate enforcement | Google tells senders to keep user-reported spam below 0.1% and never reach 0.3%. Bulk senders (~5,000+/day to Gmail) need SPF, DKIM, DMARC and one-click unsubscribe | A | [1] |
| Named business emails are personal data | UK ICO: a named work address (e.g., firstname.surname@company) is personal data. UK GDPR requires a lawful basis and telling the person | A | [2] |
| Sole traders are treated as individuals | ICO: emailing a sole trader without prior consent is likely to breach PECR | A | [2] |
| Corporate opt-outs | ICO recommends keeping a "do not email" list for companies that object | A | [2] |
| Data decay | 30–40% of B2B contact data decays per year | C\* | callboxinc.com (v1, no URL) |
| Buying committees | Average B2B buying committee is 11–13 people | C\* | autobound.ai (v1, no URL) |

---

## 2. Initial Ideal Customer Profile (ICP)

### 2.1 One-line ICP

**English-speaking B2B service agencies with 5–30 employees that do their own outbound prospecting without a dedicated sales-ops person.**

| Attribute | Criteria | Rationale |
|-----------|----------|-----------|
| **Company type** | B2B service agency or consultancy (design, development, marketing, staffing, consulting) | They prospect constantly but have no RevOps staff |
| **Headcount** | 5–30 employees | Big enough to need a pipeline; too small for enterprise tools |
| **Geography** | India, US, UK, EU | Team's market knowledge; requires GDPR/PECR-aware design |
| **Outbound maturity** | Early to mid: spreadsheets, free-tier tools, manual LinkedIn | Most open to a structured workflow |
| **Revenue range** | $200K–$5M annual billings | Budget-conscious |
| **Tech signals** | Google Workspace; basic CRM (HubSpot free, Pipedrive) | Digital-native, not enterprise-locked |

### 2.2 Disqualifiers (who is *not* the ICP)

Edge cases decided now so the PRD does not have to guess:

| Disqualifier | Why |
|--------------|-----|
| Agencies that outsource all prospecting to a lead-gen firm | They don't do the work our product helps with (tests A1) |
| Teams whose main goal is automated high-volume sending | Conflicts with our "no automatic send" rule; Instantly/Lemlist serve them better |
| Prospecting aimed mainly at **sole traders** | PECR consent rules make cold email to sole traders risky [2] |
| Enterprises with RevOps teams | Already served by Apollo/Clay; different buying process |

### 2.3 Secondary ICP (future phase)

Solo, pre-seed to seed founders doing founder-led sales. Deferred: lower volume, higher churn risk.

---

## 3. Three Buyer Jobs-to-Be-Done

### Job 1: Build a focused, qualified account list
> "Turn my rough idea of who we sell to into a prioritized list of 50–200 companies that actually fit — without days in spreadsheets."

- **Today:** manual LinkedIn searches, free-tier exports, copy-pasting into Google Sheets.
- **Signals:** vendor guides estimate tens of hours to hand-build a list (e.g., 40–80 hours per 1,000 accounts) and say lists go stale within ~90 days [3] (Grade C — a vendor estimate, not a measurement).

### Job 2: Research each account with sourced evidence
> "Before I write, I need to know what this company does and what changed recently — but I can't do that by hand for 100 companies."

- **Today:** reading each website, LinkedIn and news by hand; no record of what was checked.

### Job 3: Draft outreach I can trust and approve
> "I want emails that mention real facts about the company, and I want to check every one before it goes out."

- **Today:** writing from scratch, or AI drafts with no link back to research.

---

## 4. Evidence-Backed Workflow Pain Points

Six workflow pain points meet the bar (≥5 required). Pricing is listed separately because it is a commercial constraint, not a workflow pain.

### PP1: Contact data from databases is unreliable, so users re-check it by hand
- **Evidence:** G2's most common complaint tags for Apollo are reported as "inaccurate data" [4] (B, via a secondary summary). Apollo's own cold-email guide tells users to check that contact details are accurate before sending [5] (A).
- **Opportunity:** Company-level research; user-imported contacts; show a "last verified" date and never label an email as verified without a verified source.

### PP2: Sourced research needs expert setup
- **Evidence:** G2 reviewers describe Clay as feeling "closer to light engineering", with a few people building tables while others file requests [6] (B). Claygent returns its sources only when the prompt asks for them [7] (A).
- **Opportunity:** Cited research as the default output, with no prompt engineering needed.

### PP3: Credit-based tools create cost anxiety during research
- **Evidence:** Clay reviewers say credits run out quickly and failed lookups still consume them [6] (B).
- **Opportunity:** Show the cost of a research run before it starts; don't charge for failed lookups.

### PP4: Review exists but is not linked to evidence
- **Evidence:** Apollo and Lemlist support manual send steps where the user edits the email [8], [9] (A), but no documented feature shows the reviewer which facts support each claim (see competitor doc).
- **Opportunity:** Approval queue where every claim in a draft links to its cited source.

### PP5: Generic personalization is ignored, and AI research can still be generic
- **Evidence:** A founder who built an AI research prototype reports its emails "ended up being fairly generic anyways" [10] (C — a single anecdote).
- **Opportunity:** Only personalize from cited, recent, specific facts; flag drafts with no strong evidence instead of padding them.

### PP6: Privacy rules make "just email everyone" risky
- **Evidence:** Named work emails are personal data under UK GDPR; sole traders need consent under PECR; corporate opt-outs should be kept [2] (A).
- **Opportunity:** Store company records, not harvested personal data; a suppression list; a sole-trader warning on import.

### Commercial constraint (not counted): per-seat and credit pricing
Apollo Basic is $49/user/mo, so a 5-person team pays ~$245/mo; Clay starts at $185/mo. Lemlist's Email plan ($69/mo) and Instantly ($94/mo for outreach + leads) are cheaper (see competitor doc for sources). **Price alone is not a strong differentiator.**

---

## 5. What Users Still Verify Manually

| Manual check | Evidence |
|-------------|----------|
| Contact details are accurate | Apollo's own guide tells users to check [5] (A) |
| Personalization variables are filled and correct | Apollo blocks sending until variables are populated [5]; Lemlist recommends preview and test sends [11] (A) |
| Recipient and sending mailbox are right | Apollo pre-send checklist [5] (A) |
| Company is not an existing client | **Assumption** — not yet evidenced (A9) |
| Company truly fits the ICP | **Assumption** — not yet evidenced |
| Tone is appropriate | **Assumption** — not yet evidenced |

---

## 6. Assumptions to Validate

These are beliefs, **not facts**. None has been tested with customers.

| # | Assumption | Risk if wrong | Tested by question(s) |
|---|-----------|---------------|----------------------|
| A1 | Small agencies do their own prospecting rather than outsourcing it | No buyer | Q1, Q2 |
| A2 | Company-level research is more valuable than personal contact enrichment | Wrong feature priority | Q4, Q10 |
| A3 | Users are willing to import their own CSVs rather than expecting a built-in database | Onboarding friction | Q2, Q10 |
| A4 | Required human approval is welcome, not seen as friction | Users churn | Q7, Q8 |
| A5 | Source links increase trust in research | Over-built UI | Q5, Q11 |
| A6 | Explained scores help decisions more than a single number | UI complexity | Q6 |
| A7 | Privacy compliance is a buying factor for EU/UK-facing agencies | Over-investment | Q12, Q13 |
| A8 | Users would pay for research quality rather than choosing the cheapest sender | No pricing power | Q10 |
| A9 | Users have accidentally contacted existing clients or duplicates | Duplicate checks not valued | Q3 |

---

## 7. Customer Interview Questions

**Rule used:** ask about what people **did** recently, not what they **would** do. Hypothetical questions get polite guesses. (v2 rewrote Q8 and Q11, which were hypothetical.) **Not yet conducted.**

### ICP & list building
1. "Walk me through how you chose which companies to contact last month. What sources did you use?" *(A1)*
2. "Where does your current prospect list live, and when did you last update it? Who did it?" *(A1, A3)*
3. "Tell me about a time you contacted a company that turned out to be an existing client, partner or duplicate. What happened?" *(A9)*

### Research & qualification
4. "Pick a company you researched recently. What did you look at, and how long did it take?" *(A2)*
5. "Have you ever sent an email that referenced something wrong or outdated? What happened next?" *(A5)*
6. "Show me how you decided that one prospect was a better fit than another. Where are those notes?" *(A6)*

### Outreach & approval
7. "Who looked at the last outbound email before it was sent? How did that review happen?" *(A4)*
8. "Tell me about the last time an email went out that you wish someone had checked first." *(A4)*
9. "When did you last use AI to write outreach? What did you change before sending?" *(A5)*

### Tools & pricing
10. "Which prospecting tools are you paying for now? What made you pick them, and what did you stop using?" *(A2, A3, A8)*
11. "Tell me about the last time you didn't trust something a prospecting tool told you. How did you check it?" *(A5)*

### Privacy & compliance
12. "What happened the last time someone asked you to stop emailing them?" *(A7)*
13. "Has a client or prospect ever asked where you got their details? How did you answer?" *(A7)*

---

## 8. Outcomes This Product Could Improve

These are **hypotheses to measure in a pilot**, not projections. No revenue figures.

1. **Time to a researched list** of 50 companies (baseline to be measured in interviews, Q4).
2. **Research audit coverage:** share of accounts with cited, timestamped research (target: 100%).
3. **Duplicate contacts:** share of drafts flagged as duplicates before approval (target: 0 reaching approval).
4. **Approval trail:** share of sent-ready drafts with a recorded reviewer and evidence (target: 100%).
5. **Unsupported claims:** share of draft sentences with no linked source (target: 0).

---

## Sources (v2 sources accessed 2026-11-11 via web search)

1. Google — "Email sender guidelines FAQ" https://support.google.com/a/answer/14229414?hl=en
2. UK ICO — "Business-to-business marketing" https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/
3. Agency Leads — "Lead Generation for Agencies" (vendor guide) https://agency-leads.com/recruiter-tips/lead-generation-for-agencies/
4. Salesforge — "Apollo.io Review 2026" (competitor-written, summarizing G2) https://www.salesforge.ai/blog/apollo-io-review
5. Apollo Knowledge Base — "How to Do Cold Emailing Right with Apollo" https://knowledge.apollo.io/hc/en-us/articles/27155524158861-How-to-Do-Cold-Emailing-Right-with-Apollo
6. G2 — Clay Reviews https://www.g2.com/products/clay-com-clay/reviews
7. Clay Blog — "Use Web Scraping to Enrich Your Data" https://www.clay.com/blog/use-web-scraping-to-enrich-your-data
8. Apollo Help — "Should I Send a Manual or Auto Email?" https://support.apollo.io/hc/en-us/articles/360000293391-Should-I-Send-a-Manual-or-Auto-Email-
9. lemlist Help — "Mark steps as manual" http://help.lemlist.com/en/articles/10301600-mark-steps-as-manual
10. Lior N. (Substack) — "Working on a new idea, and then discarding it" https://liorn.substack.com/p/working-on-a-new-idea-and-then-discarding
11. lemlist Help — "Send a test email to verify preview" https://help.lemlist.com/en/articles/4510502-send-a-test-email-to-verify-preview

**Known gap:** Reddit could not be searched (our search tool is blocked from reddit.com). First-hand user quotes from r/sales or agency communities should be collected by hand.

---

## Change Log

| Version | Date | Change |
|---------|------|--------|
| v1 | 2026-11-10 | Initial draft |
| v2 | 2026-11-11 | Evidence grades and full URLs; primary sources (Google, ICO) for market forces; ICP disqualifiers; pain points rebuilt on stronger evidence, pricing moved out of the count; interview questions rewritten to ask about past behavior and mapped to assumptions; outcomes reframed as measurable hypotheses |
