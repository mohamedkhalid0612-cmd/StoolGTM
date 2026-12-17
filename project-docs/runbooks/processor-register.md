# Processor register

> Milestone 6, requirement NFR-PRIV-6 (PRD v2.2) and risk RK27. Written 2026-12-17 by WS-SEC from the code and the PRD. This is a working register, not legal advice. A processor is a company that handles our customers' data for us.
> Rule for this file: a term is only marked REVIEWED when a named person has read the current terms and the date is written here. Nothing is marked REVIEWED today, because no review has been done. The status stays OPEN until then.
> Gate: the pilot go / no-go (MS6) needs every row to be REVIEWED or an owner-signed exception.

## How to read the table

- **Data it gets**: what we send or store there. "Personal data" means a name, a work address, a LinkedIn link or the text of a message a person wrote.
- **Where**: the region or place, as far as we know. UNKNOWN means we have not confirmed it yet.
- **Terms to review**: the documents that must be read before the pilot.
- **Status**: OPEN (not reviewed) or REVIEWED (with date and reviewer).

## The register

| Processor | What it does for us | Data it gets | Personal data? | Where | Terms to review | Status |
|-----------|--------------------|--------------|----------------|-------|-----------------|--------|
| **Supabase** | The database, sign-in (Auth) and file-less job storage. Holds everything an organization has in the product. | Organizations, members (sign-in address), companies, saved contacts (name and LinkedIn link), findings (short snippets), drafts, replies (text kept 30 days), audit log, usage counters, LinkedIn tasks. | Yes. The most. | UNKNOWN. Confirm the project region in the Supabase dashboard and write it here. | Supabase terms of service, data processing addendum (DPA), sub-processor list, security overview. Confirm backups (NFR-REL-4) and the plan. | OPEN |
| **Firecrawl** | Reads one page of a company's own public website at a time (`/scrape` only, basic proxy, rule S2). | The address of a company website page. It returns the page content to us. We never send a person's data. | No by design. A public page can name a person; we keep only a snippet of at most 300 characters. | UNKNOWN (service provider's choice). | Firecrawl terms of service, privacy policy, DPA, data retention of scraped content, acceptable use (robots and site terms). | OPEN |
| **Anthropic (Claude API)** | Reads the research snippets and writes structured findings, drafts, scores and (CR-018) classifies and answers a reply. Claude gets no tools (rule S4). | Company facts, snippets, the ICP and offer text, the draft text. For reply reading (CR-018 F3, F4): the text of a reply a contact wrote. For persona scoring: draft text. | Yes in one place: the text of a reply is personal data and leaves the server only to this provider. | UNKNOWN. Confirm the data location offered on our plan. | Anthropic commercial terms, DPA, zero data retention options, usage policy, sub-processors. Decide whether API data may be used for training (it should not). | OPEN |
| **Hugging Face** | Hosts the Next.js app in a Space (PRD section 13.1), and is where the Laya model is published. | Everything that passes through the app server in transit and in memory: requests, sessions, secrets set as Space secrets. The app stores no business data on the Space disk. | Yes, in transit. | UNKNOWN. Confirm the Space region and whether it is a private Space. | Hugging Face terms of service, privacy policy, DPA for Spaces, Space secrets handling, uptime and sleep behavior (RK18). | OPEN |
| **The local companion** (the person's own computer) | A small program that drives the person's own Chrome to look up and read LinkedIn for tasks the product hands out. It is not a company; it runs on the customer's side. | LinkedIn pages the person is logged in to, on their own computer. Sends back to our server only the task result (a code, and for the reading tasks the card fields or reply text the task asks for). | Yes. Names, headlines, profile links and reply text pass through it. | The customer's computer. It talks only to our API address. | No processor terms. Review instead: the customer's duty under LinkedIn's terms of use (the customer's own account and risk), the companion rules S22 and S25, and the pairing and device-revocation steps. | OPEN (customer duty to be stated in the pilot terms) |

## What each processor must NOT get (checked by code or scan)

- No cookie, session or password of another site ever leaves the customer's computer (rule S22, a text scan of the companion).
- No email address or name is put in an audit row, a log line or an error message (rules S24 and S31).
- Firecrawl is only ever called for `/scrape` (rule S2). Claude is never given tools (rule S4).
- The product sends no message to anyone (rules S3, S18, S19). Sending is done by a person.

## Open questions for the owner

1. Which Supabase region holds the pilot data? If it is outside the UK or EU, how is a transfer covered (standard contractual clauses in the DPA)?
2. Is the Anthropic account set to no training on API data, and is zero data retention available?
3. Is the Hugging Face Space private, and is that enough for production traffic? (RK18 suggests an always-on host for the pilot.)
4. Who signs the DPAs (founder or a legal adviser)?
5. When a customer asks "who handles my data", this register is the answer. Publish a plain-English copy before the pilot.

## Review log

| Date | Processor | Reviewer | Documents read | Outcome |
|------|-----------|----------|----------------|---------|
| (none yet) | | | | |
