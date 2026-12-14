# CR-015 Kickoff: Outreach workspace

> Written 2026-12-14 by the coordinator. Source: the owner's pasted dashboard design and his four answers (O1 to O4), recorded in `change-requests.md` (CR-015, CR-016). **Nothing here is built.** The build starts after the M5 gate is closed. The numbered decisions below are binding for the workstreams once the owner confirms the open ones (marked OPEN).

## What this adds, and what it never does

A person marks an approved, exported draft as **sent** (email or LinkedIn), records what happened (**outcome**), sets a **follow-up** date, groups companies into **campaigns** and can ask for one AI-written **follow-up message**. Home shows the numbers. The product never sends anything: "sent" is what a person did, in their own mailbox or on LinkedIn (PRD section 6.6; prohibited actions P1 and P7; safety-scan rules S18 to S20 stay). No browser automation, no cookies, no LinkedIn pages read, no personal LinkedIn address or name stored (CR-016 is the record of why).

## Binding design decisions

1. **Where it starts.** Only an `EXPORTED` draft can be marked sent (it has been copied or exported, so a person took it out of the product). One `outreach_messages` row per draft (`unique (draft_id)`). Marking twice answers 409.
2. **Who.** Mark as sent, set an outcome, change a follow-up date: Reviewer and Admin (the roles that copy and export). Everyone in the organisation can read the Outreach list and the Home numbers. A Researcher cannot mark anything sent.
3. **Gates.** A company that is SUPPRESSED, BLOCKED_EXISTING_CLIENT or ON_HOLD cannot be marked sent (409, same wording family as approve). Setting an outcome stays allowed (a reply can arrive while a hold is open) but a hold or suppression placed later is shown next to the message.
4. **Channels.** `email` or `linkedin`, chosen by the person at Mark as sent. `sent_on` defaults to today and may be set to an earlier date (not in the future).
5. **Outcomes.** `REPLIED`, `MEETING`, `NO_REPLY`, `BOUNCED` or none yet (FR-OUT-1). An outcome can be changed; each change is audited with the previous value. A `BOUNCED` or `REPLIED` outcome clears the follow-up date. A reply does not suppress the company by itself; a person uses the existing hold or list actions.
6. **Open on LinkedIn.** A plain link in the person's own browser: `https://www.linkedin.com/search/results/companies/?keywords=<company name>`, `target="_blank"` and `rel="noopener noreferrer"`, built in the browser from the company name. Our server makes no request to LinkedIn and stores nothing about the click.
7. **Follow-up dates.** Set at Mark as sent (quick picks 3, 5, 7 days or none) and editable. The bell gets one new kind, `follow_up_due`, for a date that has arrived and has no outcome yet; the Outreach page has a Due filter; Home has a Due card. Reminders only: nothing is sent.
8. **Campaigns.** A named group of companies (`name` unique per organisation, 1 to 80 characters), channel `email`, `linkedin` or `both`, status `ACTIVE` or `ARCHIVED`. A company is in at most one ACTIVE campaign (`unique (company_id)` where the campaign is active, enforced in the service and by a guard). Adding a company never starts research and never creates a draft. Admin and Reviewer manage campaigns (OPEN: confirm); everyone reads them. Archiving keeps the history and frees the companies.
9. **Campaign numbers.** Per campaign, counted from the business tables: companies, researched, draft ready, approved, sent, replied, meetings, follow-ups due. `outreach_messages.campaign_id` copies the company's active campaign at Mark as sent, so later moves do not rewrite old numbers.
10. **Home numbers.** `DashboardSummary` gets `leads_total` (companies that are not suppressed, blocked or existing clients), `contacted` (companies with a sent message), `replied`, `meetings`, `follow_ups_due`. The reply rate is computed in the UI as replied divided by contacted. Activity metrics get `messages_sent` and `outcomes_recorded`. Every number is read from business tables, never from the audit log (CR-012 decision 3).
11. **Follow-up message (phase D).** Eligible when the first message is sent, has no REPLIED, MEETING or BOUNCED outcome, and the company is not blocked, suppressed or on hold. At most one follow-up per first message (OPEN: confirm). It is a draft with `sequence = 2` and `parent_draft_id`; versions, edit, reject, revoke, copy, export, reader scores and the one-by-one approval work as for a first draft. It may cite only the facts in the first message's evidence snapshot (never new research). It counts toward the 200 drafts per month cap.
12. **Validator.** The same six rules plus **V7, no false familiarity**: the follow-up must not claim an earlier reply, call, meeting or agreement. V7 is code (phrase and pattern checks on the text, as V4 and V6 are), with a failing and an honest passing example per pattern. A failure gets one regeneration, then NEEDS_RESOLUTION, as in FR-DRF-4.
13. **Prompt.** `followup-v1` in `lib/ai/prompts.ts` with a mock in `lib/ai/draft-mock.ts` and the development task queue. The first message and its outcome state are data in a labelled block, never instructions (P5).
14. **Data, retention and privacy.** Outcomes are stored per company, not per person. No contact name, address or LinkedIn URL is stored. The new tables join the retention table (NFR-PRIV-2) and the data-subject runbook in M6 (an objection removes the company's outreach rows along with the rest).
15. **Database.** New migration files only (never edit an existing one): `outreach_messages`, then `campaigns` and `campaign_companies`, then `drafts.sequence` and `parent_draft_id` with `unique (company_id, sequence, version)` replacing `unique (company_id, version)`. Members read their own organisation's rows; every write goes through the server; guard triggers keep organisation, company, draft and campaign consistent and require the draft to be EXPORTED (pattern: `20261210030000_sec_m5_drafts_guard.sql`). Dry run first, applied only after the owner's separate yes.
16. **Audit.** New actions `OUTREACH_MARKED_SENT`, `OUTREACH_OUTCOME_SET`, `OUTREACH_FOLLOW_UP_SET`, `CAMPAIGN_CREATED`, `CAMPAIGN_UPDATED`, `CAMPAIGN_COMPANY_ADDED`, `CAMPAIGN_COMPANY_REMOVED`, `FOLLOWUP_DRAFT_REQUESTED`. No message text in any audit row or log.
17. **No-send proof.** The safety scan keeps S18 to S20. A new rule finds no browser-automation package or cookie handling in product code (`puppeteer`, `playwright`, `selenium`, writes to `document.cookie`, a LinkedIn host in any server `fetch`).

## Phases and work packages

| Phase | Content | Workstreams |
|-------|---------|-------------|
| A | Tables and guard; contract `lib/contracts/outreach.ts`; routes (`POST /api/drafts/[id]/sent`, `PUT /api/outreach/[id]/outcome`, `GET /api/outreach`); Mark as sent, Open on LinkedIn and outcome on the approval view; Outreach page; Home numbers | WS-BE, WS-FE, WS-SEC, WS-QA |
| B | `follow_up_on`, bell kind, Due filter and card | WS-BE, WS-FE, WS-QA |
| C | Campaign tables and routes; Campaigns pages; Add to campaign on Companies and on a confirmed shortlist | WS-BE, WS-FE, WS-SEC, WS-QA |
| D | `drafts.sequence`; `followup-v1`, mock, queue task; V7; follow-up request and label in the approval view | WS-AI, WS-BE, WS-FE, WS-QA |

Each phase is green (unit, offline acceptance, live, security, safety scan) before the next one starts. Practice-mode mocks (`lib/ui/mocks`) come first so the screens can be seen before the migrations are applied.

## Open for the owner

- Confirm that Admin and Reviewer manage campaigns (decision 8).
- Confirm one follow-up per first message (decision 11).
- The legal view on storing outcomes (decision 14) is not obtained; recorded as a risk, as for CR-013.
