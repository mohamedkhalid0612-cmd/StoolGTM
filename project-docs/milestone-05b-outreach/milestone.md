# M5b: Outreach Workspace (CR-015)

> Status: **PHASE A IN PROGRESS** (started 2026-12-15 on the owner's instruction, before the M5 gate is decided; nothing merged or committed, migrations written but not applied) · Gate: the CR-015 Green Gate needs the owner's approval; the M5 gate is still open. Kickoff pack: `../cr015-kickoff.md` (binding design decisions). Change request: `../change-requests.md` (CR-015, with CR-016 as the record of the LinkedIn cookie request).

## Goal

After a draft is approved and copied, a person can mark it as sent, record the outcome, keep follow-up dates, group companies into campaigns and ask for one AI-written follow-up. Home shows the outreach numbers. Nothing is sent by the product.

## Scope

**In scope**
- Mark as sent (email or LinkedIn), outcome, Open on LinkedIn (company search link), Outreach page, Home numbers (phase A)
- Follow-up dates, bell reminder, Due list and card (phase B)
- Campaigns with funnel numbers, Add to campaign (phase C)
- AI follow-up message with rule V7 and the same one-by-one approval (phase D)

**Out of scope**
- Any automatic sending, email or LinkedIn (F1 stays off); LinkedIn cookie or session automation (CR-016, proposed only)
- Reading LinkedIn pages; storing a person's name, address or LinkedIn URL
- A separate analytics page (Home carries the numbers)

## Requirements (new rows; also in `../requirements-traceability.md`)

| ID | Priority | Requirement | Phase |
|----|----------|-------------|-------|
| FR-OUT-1 | P0 (moved up from P1 by CR-015) | Optional outcome per sent message: replied / meeting / no reply / bounced | A |
| FR-OUT-3 | P0 | A person marks an EXPORTED draft as sent (email or LinkedIn); the product sends nothing; blocked, suppressed and held companies refuse | A |
| FR-OUT-4 | P0 | Follow-up date per sent message; a reminder in the bell and a Due list; reminders only | B |
| FR-CMP-1 | P0 | Named campaigns; a company is in one active campaign at a time | C |
| FR-CMP-2 | P0 | Campaign funnel numbers read from business tables | C |
| FR-CMP-3 | P0 | Adding to a campaign never starts research or a draft | C |
| FR-DRF-7 | P0 | One AI follow-up per first message, from the first message's checked facts, six rules plus V7, one-by-one approval, counted in the draft cap | D |
| FR-DSH-1 | P0 | Home shows leads, contacted, replied, meetings, reply rate and follow-ups due | A, B |

**User stories:** US13 (Human approval) extended; new stories to be written with the acceptance cases at kickoff.

## Acceptance cases (to be built as `tests/acceptance/CR015-*.test.ts`)

| Case | What it proves |
|------|----------------|
| C15-A01 | A Reviewer marks an EXPORTED draft as sent; a DRAFT_READY or APPROVED draft is refused (409); marking twice is refused; the audit row has no text |
| C15-A02 | A Researcher cannot mark sent or set an outcome (403); everyone can read the list |
| C15-A03 | A suppressed, existing-client or held company cannot be marked sent (409) |
| C15-A04 | Outcome set and changed; a reply or bounce clears the follow-up date; each change audited with the old value |
| C15-A05 | Open on LinkedIn is a plain new-tab link built from the company name; no server request to LinkedIn |
| C15-A06 | Home numbers equal counts computed from the tables; reply rate is replied divided by contacted |
| C15-B01 | A due follow-up appears in the bell once, with its own key; setting an outcome removes it |
| C15-C01 | A company is in one active campaign; adding to a second is refused; archiving frees it |
| C15-C02 | Campaign funnel numbers match the tables; moving a company does not rewrite old messages |
| C15-C03 | Adding to a campaign starts no research and creates no draft |
| C15-D01 | Follow-up eligibility: not before sent, not after a reply, meeting or bounce, not for a blocked company, only one |
| C15-D02 | Follow-up cites only the first message's evidence; a new fact is refused (V1) |
| C15-D03 | V7 refuses a claimed reply, call or meeting and passes honest wording; two failures end NEEDS_RESOLUTION |
| C15-D04 | A follow-up counts toward the 200 drafts per month cap |
| C15-S01 | Cross-organisation access answers 404 for every new route; the Data API cannot write the new tables; the guard triggers refuse a mixed-organisation row |
| C15-S02 | Safety scan clean; no browser-automation package, cookie handling or LinkedIn host in product code |

## Dependencies

- M5 gate closed (the draft states, copy and export, the approval view)
- Migrations applied only after the owner's separate yes

**Inputs:** exported drafts · **Outputs:** sent records, outcomes, follow-ups, campaigns, follow-up drafts
