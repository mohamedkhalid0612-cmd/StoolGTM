# Data Sources & Permissions

> **Project:** AI GTM Research & Outreach Preparation Agent
> **Author:** Mohamed Khalid M F
> **Date:** 2026-11-13 (v1) · 2026-11-19 (v2)
> **Phase:** Day 2 — Research (source legality)
> **Status:** Draft v2 — awaiting mentor review

> ⚠️ **Approved change (v2, clarified in v2.1):** the product now **gathers contact info**, and **after a human approves each message, sends it automatically** instead of the user sending it by hand (see `02-agent-workflow-and-test-cases.md`). The developer confirmed in chat on **2026-11-19** that the founder approved this. **The approver's name and a written approval record are not yet attached; attach them before mentor review.** Sections 1, 2, 5.1 and 6 changed. The legal findings in §5 did **not** change, and automated sending makes them more important.

> ⚠️ **Not legal advice.** This document summarizes public guidance to guide product design. It is **not** a legal certification. Any launch decision about a market (especially the EU) needs review by a qualified lawyer.

---

## How to Read This Document

- Sources were found on **2026-11-13** through web search. Facts come from the search engine's extract of each page; pages were **not read in full**. Open each URL before relying on it.
- **Primary** = the law, regulator or official API docs. **Secondary** = commentary by law firms or vendors.
- Statements marked **(design choice)** are our own decisions, not legal requirements.

---

## 1. Permitted Ingestion Modes

The product accepts company records in only these ways. Anything else is out of scope.

| Mode | What it is | Who is responsible for the data | Status |
|------|-----------|----------------------------------|--------|
| **M1 — CSV upload** | The user uploads a CSV of prospect companies they already hold (e.g., an export from their own CRM or a list they built) | The uploading organization | ✅ MVP |
| **M2 — Manual entry** | The user types one company into a form | The user | ✅ MVP |
| **M3 — First-party lists** | The user uploads **their own** existing-client list and do-not-contact (suppression) list, used only for blocking | The uploading organization | ✅ MVP (blocking only) |
| **M4 — Authorized registry API** (optional) | Look up a company in an official registry to confirm it exists and is active. Example: UK Companies House public data API | Registry terms apply | ⏳ Optional, post-MVP |
| **M5 — Automated lead generation** (new in v2) | The agent finds candidate companies that match the ICP it built from the client's website | The client organization (as sender) and us (as processor) | ⚠️ Approved; **source not yet decided.** Allowed only from sources that meet §2 and §3 (e.g., M4 registry data, companies' own public websites). Bought lists and platform scraping stay excluded |

### 1.0 Contact info gathering (new in v2)

| Rule | Detail |
|------|--------|
| What may be collected | **Business** contact points published by the company itself: role or team emails (e.g., `operations@`), named work emails shown on the company's own site, and the **company's** LinkedIn / Instagram page URLs |
| Where from | The company's own website (under §3 rules), the client's own files (M1–M3), or an authorized registry (M4) |
| Never collected | Personal phone numbers, personal/free-mail emails, home addresses, private social profiles |
| Never created | **No guessed addresses** (first.last@…), no mail-server "pinging" to test addresses |
| Labelling | Every contact keeps its source URL and date; none is ever labelled "verified" without a verified source |
| Personal data | A named work email is personal data under UK GDPR [6], so a documented lawful basis (LIA, [7]) is needed before sending |

### 1.1 Required fields and provenance (M1, M2)

Every imported record must carry where it came from. **(design choice)**

| Field | Required | Example | Why |
|-------|----------|---------|-----|
| `company_name` | ✅ | Northwind Design Ltd | Display and conflict checks |
| `domain` | ✅ | northwind.example | Main duplicate key; research starting point |
| `country` | ✅ | GB | Decides which compliance rules apply |
| `source_of_record` | ✅ | "Own CRM export", "Met at event", "Manual research" | Data provenance |
| `collected_on` | ✅ | 2026-10-01 | Shows how old the record is |
| `contact_role` | Optional | "Head of Operations" | Role only — names are optional and never enriched |
| `contact_email` | Optional | — | Accepted only if the user supplied it; **never** labelled "verified" |
| `notes` | Optional | Free text | Treated as **data**, never as instructions |

**Upload attestation (design choice):** before an upload is accepted, the user ticks: *"These records were obtained lawfully, I am allowed to use them for B2B prospecting, and they do not include people who asked not to be contacted."* The tick, user, time and file name are written to the audit log.

### 1.2 Optional M4: UK Companies House public data API

| Item | Detail | Source |
|------|--------|--------|
| What it gives | Official company details (name, number, status, registered address) for UK companies | [1] |
| Access | Requires an API key | [1] |
| Rate limit | **600 requests per 5 minutes per key**; exceeding it returns HTTP 429 for the rest of the window | [1], [2] |
| Enforcement | Companies House may ban applications that regularly exceed **or try to bypass** the limits | [2] |
| What we would use | Company name, number, status, incorporation date — to confirm a company is real and active | (design choice) |
| What we would **not** use | Officer (director) personal details — that is personal data and outside our "company-level" rule | (design choice) |

**Why optional:** CSV + manual entry already meet the MVP. An API adds key management and terms review, which needs founder approval.

---

## 2. Sources We Will Not Use

| Source / method | Why not | Rule from brief |
|-----------------|---------|-----------------|
| Scraping LinkedIn or other social platforms (profiles, search results, member lists) | Platform terms; personal data. **v2 note:** a company's own LinkedIn/Instagram page URL may be recorded when the company publishes it on its own website (§1.0), but the platforms themselves are not scraped | Brief v1 exclusion; v2 founder-approved change covers contact gathering, not scraping |
| Bought or rented contact lists with no provenance | Contacts may have opted out; the buyer still carries legal responsibility [5] | Use only permitted data |
| Guessing email addresses (e.g., first.last@) or "pinging" mail servers to verify them | Creates personal data we did not receive; can trip spam traps | Never claim verified emails without a verified source |
| Pages behind logins, paywalls or CAPTCHAs | Bypassing access controls | No bypassing website restrictions |
| Pages disallowed by `robots.txt` | The site asked crawlers not to fetch them (see §3) | No prohibited scraping |
| Personal-data enrichment providers (phone numbers, personal emails) | Outside company-level scope | No harvesting personal contact data |

---

## 3. Rules for Researching Company Websites

Research reads a **small number of public pages on the company's own website** (e.g., home, about, services, news, careers).

| Rule | Detail | Basis |
|------|--------|-------|
| **Check `robots.txt` first** | If the path is disallowed for our crawler, do not fetch it | RFC 9309 [3] |
| **robots.txt is not permission** | RFC 9309 says its rules "are not a form of access authorization". An allowed path can still be restricted by the site's terms, so we keep fetching minimal | [3] |
| **Low volume** | At most **10 pages per company** and **1 request per second per domain** | (design choice) |
| **Identify ourselves** | Send a clear user-agent string naming the product | (design choice) |
| **No evasion** | No proxies to hide identity, no login, no CAPTCHA solving, no retrying blocked requests in a loop | Brief: no evasion |
| **Store minimal content** | Keep the URL, retrieval time and a **short snippet** (≤ 300 characters) that supports each finding — not full page copies | (design choice) |
| **Page text is data** | Text on a website is never treated as an instruction to the agent (protects against prompt injection) | Brief: untrusted data |

---

## 4. Data Provenance Model

Every piece of information the product shows has a **provenance label**. This is what makes the "fact vs hypothesis" rule enforceable (see doc 02-agent-workflow).

| Label | Meaning | Example |
|-------|---------|---------|
| `USER_SUPPLIED` | Came from the user's CSV or form; **not independently checked** | Company name typed by the user |
| `VERIFIED_SOURCE` | Found on a permitted public page or registry, with URL, retrieval time and supporting snippet | "Opened Leeds office" — news page, retrieved 2026-11-13 |
| `REGISTRY` | Confirmed by an official registry (M4) | Status "active" from Companies House |
| `AI_HYPOTHESIS` | An inference the AI made; **not a fact** | "May need a website redesign" |
| `CONFLICTING` | Two sources disagree | CSV says "Northwind Design", website says "Northwind Studio" |

---

## 5. Email Marketing Compliance Risks by Market

**v2:** the product now **sends messages automatically** on the client's behalf, so these rules apply to every message it sends, not just to drafts. Under CAN-SPAM, hiring someone else to send does not remove the client's responsibility [5]. Our ICP covers India, US, UK and EU.

| Market | Key rule for B2B email | Risk for our users | Grade | Source |
|--------|-----------------------|--------------------|-------|--------|
| **UK** | PECR: no consent needed to email **corporate subscribers** (companies, LLPs); identity must be clear; opt-out must be offered. **Sole traders** are treated like individuals — consent needed. Named work emails are personal data under UK GDPR, so a lawful basis is needed | Medium | A | [6] |
| **UK (lawful basis)** | Legitimate interests needs a documented **three-part test** (purpose, necessity, balancing) before processing; people have an **absolute right to object** to direct marketing | Medium | A | [7] |
| **US** | CAN-SPAM **applies to B2B email**. No opt-in needed, but: accurate headers, non-misleading subject, a postal address, a working opt-out honoured within **10 business days**. Hiring someone else to send does not remove responsibility | Medium | A | [5] |
| **Germany** | UWG §7(2) No. 2: advertising email without **prior express consent** is always an unreasonable nuisance — **including B2B**. A business email shown on a website is not consent | 🔴 **High** | A (statute) / B (case-law summaries) | [8], [9] |
| **Other EU countries** | Rules differ by country; **not researched today** | Unknown | — | — |
| **India** | DPDP Act: consent, notice and rights provisions reported to commence **~13 May 2027**; business contacts' personal data likely in scope. Until then, TRAI rules govern some marketing channels | Medium (rising) | C (secondary only) | [10] |

### 5.1 What the product does about these risks (design choices)

| Risk | Product behaviour |
|------|-------------------|
| Record looks like a sole trader or uses a personal email domain (gmail.com, etc.) | Flag `PERSONAL_DATA_RISK`; **never auto-sent**; held for a human |
| Company country = **DE** | Reviewer must confirm prior consent before approving; at send time a stored consent record is required, otherwise `SEND_BLOCKED_CONSENT` |
| Country not researched (other EU) | Flag `REGION_RULES_UNKNOWN`; **not auto-sent** until rules are researched (design choice, pending founder confirmation) |
| Every sent email (all markets) | Must include sender identity, postal address and a working opt-out, or it is blocked (`SEND_BLOCKED_CONTENT`) |
| Opt-out received | Added to the suppression list automatically and immediately; queued messages to that domain cancelled (well inside the US 10-business-day limit [5]) |
| Spam complaints rising | Sending pauses before the provider's limit is reached |

---

## 6. Automated Sending Controls (replaces the v1 "No-Send Boundary")

v1 had a hard no-send rule. The founder-approved v2 workflow sends automatically, so these controls take its place. Full pre-send checks are in `02-agent-workflow-and-test-cases.md` §5.

0. **Human approval first.** Only messages approved one by one by a Reviewer are sent; editing after approval requires re-approval. No auto-approve, no bulk approve.
1. **Client's own accounts only.** Messages are sent from email or social accounts the client connected and authorized. The agent never creates sender accounts.
2. **Access is limited and revocable.** Store only the send permission needed (e.g., an OAuth send scope), never the client's password; the client can disconnect at any time. Connecting a sending integration is a sensitive integration and needs a security review before build.
3. **Pre-send checks are mandatory.** Suppression re-check, personal-data block, Germany consent, required content, volume caps and spam-rate pause (see §5.1).
4. **Data cannot trigger a send.** Text in lead data or website pages can never add recipients, change content or start a send (`INJECTION_TEXT_DETECTED`).
5. **Every send is logged** with recipient, channel, cited fact IDs, persona score, sender account and time.
6. **LinkedIn / Instagram:** automated messaging on these platforms may break their terms. **Not checked yet**; these channels stay off until their terms are reviewed (D8).

---

## 7. Assumptions & Open Questions

| # | Assumption / question | How to resolve |
|---|----------------------|----------------|
| D1 | Users will accept an upload attestation without it feeling like friction | Interview question Q2 / usability test |
| D2 | Company websites in our ICP mostly allow basic crawling of public pages | Sample 20 synthetic-like real domains later, with mentor approval |
| D3 | Germany should be warned-and-gated, not blocked entirely | **Founder + legal decision** |
| D4 | India's DPDP commencement date (~May 2027) is correct | Check the official Gazette notification |
| D5 | Companies House terms allow our use case | Read full terms before any M4 build |
| D6 | 10 pages / 1 request per second is polite enough | Review against target sites' terms |
| D7 | Which source(s) M5 automated lead generation will use | Founder / developer decision; must meet §2 and §3 |
| D8 | LinkedIn and Instagram terms allow automated messages | Read the platform terms before build |
| D9 | A legitimate interests assessment (LIA) covers automated sending to UK named work emails | Write and review the LIA before launch [7] |
| D10 | Written founder approval for v2 exists | Attach the record before mentor review |

---

## Change Log

| Version | Date | Change |
|---------|------|--------|
| v1 | 2026-11-13 | Ingestion modes M1–M4, refused sources, website rules, provenance, compliance by market, no-send boundary |
| v2 | 2026-11-19 | Founder-approved change (confirmed by the developer in chat; written record pending): added M5 automated lead generation and §1.0 contact gathering; updated §2 social-platform row, §5 intro and §5.1 behaviours for automated sending; replaced §6 no-send boundary with automated sending controls; added D7–D10 |
| v2.1 | 2026-11-19 | Clarified: every message is human-approved before automated sending; added approval as the first sending control; DE consent confirmed at approval |

---

## Sources (accessed 2026-11-13 via web search)

1. Companies House — "Rate limiting" (developer specs) https://developer-specs.company-information.service.gov.uk/guides/rateLimiting
2. Companies House — "Developer guidelines" https://developer.company-information.service.gov.uk/developer-guidelines
3. IETF — RFC 9309, "Robots Exclusion Protocol" https://www.rfc-editor.org/rfc/rfc9309.html
4. IETF — RFC 2606, "Reserved Top Level DNS Names" https://www.rfc-editor.org/rfc/rfc2606.txt
5. US FTC — "CAN-SPAM Act: A Compliance Guide for Business" https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business
6. UK ICO — "Business-to-business marketing" https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/
7. UK ICO — "Legitimate interests" https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/lawful-basis/a-guide-to-lawful-basis/legitimate-interests/
8. Germany — § 7 UWG (statute text) https://www.gesetze-im-internet.de/uwg_2004/__7.html
9. dejure.org — § 7 UWG with case-law references https://dejure.org/gesetze/UWG/7.html
10. India Briefing — "DPDP Rules 2025 Notified" (secondary) https://www.india-briefing.com/news/dpdp-rules-2025-india-data-protection-law-compliance-40769.html/
