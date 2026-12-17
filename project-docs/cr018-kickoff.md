# CR-018 Kickoff: Autopilot (hands-off outreach from the ICP to a booked meeting)

> Written 2026-12-16 by the coordinator on the owner's instruction: "the end result of the whole gtm tool should be that a meeting must be booked with the customer for the owner through an automated process, from the ICP onboarding till sending the message and the follow up until the meeting is booked ... drafted messages do not require any human approval; the message should be sent as long as it gets the required score." The owner's four answers are in the table below.

## What it is, in one paragraph

After a person has done the one-time onboarding (the ICP and the offers, connecting the companion, connecting the booking calendar, switching Autopilot on), the tool runs the whole loop on its own: it finds companies that fit the ICP, researches them, finds a person to write to, writes the first message and the follow-ups, sends them through the LinkedIn companion when they pass the automatic checks, reads the replies, answers them with proposed times, and records the meeting when it is booked. A person is told only about exceptions (a stop, a complaint, a restriction notice, a reply the AI must not answer).

## Owner decisions (2026-12-16, binding)

| # | Decision |
|---|----------|
| A1 | **No per-draft human approval while Autopilot is ON.** A draft is approved and sent automatically when every automatic check passes and the reader score reaches the threshold. The owner reports that the founder approved this in writing (the file is to be filed in `project-docs/cr018/`; the coordinator has not read it). |
| A2 | **Replies are read and answered by the AI**, which proposes meeting times. This means the companion reads the conversation with a contact. |
| A3 | **LinkedIn only for now.** No email sending (F1 stays off); the same loop runs on the companion. |
| A4 | **Contacts are found by the companion searching LinkedIn** (the owner chose this over a contact-data service, over company team pages and over typing contacts in). |
| A5 | **The goal:** a meeting booked with the prospect for the owner, through an automated process. The meeting is counted when the booking calendar confirms it. |

## What changes in the rules (CR-016 rules that this CR supersedes, for Autopilot only)

| Rule before | Under Autopilot |
|-------------|-----------------|
| P7 / PRD: a person approves every draft one by one; "auto-approve, bulk approve" not planned | The **system** approves a draft when the gate below passes, only while the organization has Autopilot ON. Every automatic approval is audited with the checks and the score that allowed it. Person approval stays available and is the default (Autopilot OFF). |
| CR-016 K6: a person types contacts; nothing is read from LinkedIn to get them | The companion **searches LinkedIn people of a company** (task FIND_CONTACTS) and reads the result cards: name, headline, profile link, nothing else. |
| CR-016: no reading of the LinkedIn inbox | The companion **reads the conversation with a contact** the product already wrote to (task CHECK_REPLY): the contact's new messages only. |
| CR-016: the person queues each draft | The system queues approved drafts itself, one contact at a time, inside the server's limits. |

## What does NOT change (binding)

- No password, cookie, session token or storage is ever typed, read, copied or sent. The person logs in themselves in the visible window.
- No CAPTCHA solving, no bypass of a login check, security prompt, rate limit or restriction notice (P4): the companion stops, reports NEEDS_PERSON and the server pauses the organization. No proxies, no stealth, no fingerprint tricks, no jitter to look human.
- The server enforces every limit on every claim. New limits for searches and reply checks are added; the existing ceilings stay.
- Rehearsal first: every new task kind works in rehearsal (opens pages, finds elements, reports counts, clicks and sends nothing) and the owner runs it on a real account before Autopilot is ever switched on.
- No email is sent. The server itself never sends anything; only the companion on the owner's computer does.
- Tests never touch linkedin.com: the local mock page only (extended with a people-search page and a conversation page).
- A company that is suppressed, blocked, on hold, or a record in Germany that needs a person's consent confirmation (F5) is NEVER auto-approved. Whoever replies "stop" or "unsubscribe" in any wording is suppressed at once and nothing more is sent to them.

## The loop: who does each step

| Step | Today | Under Autopilot | Phase |
|------|-------|-----------------|-------|
| 1. ICP, offers, qualification criteria | Person, once | Person, once (the only required onboarding) | - |
| 2. Find companies (Discover) | Person starts a search | The system runs the search on the ICP on a schedule within the daily number | F1 |
| 3. Confirm the shortlist | Person confirms | The system confirms the companies that meet the criteria threshold, within the cap | F1 |
| 4. Research | Person starts it | The system starts it for confirmed companies within the research caps | F1 |
| 5. Find a person to write to | Person types the contact | The companion searches LinkedIn for the ICP's titles; the server picks the best match | F2 |
| 6. First message | AI drafts; person approves | AI drafts; the gate approves | F1 |
| 7. Connection request, wait for acceptance, send | Companion, after a person queues | The system queues; the companion runs (existing E1 to E3) | F1 |
| 8. Follow-up | Person asks; AI drafts; person approves | The system asks after N days without a reply; the gate approves | F1 |
| 9. Read replies | Person records the outcome | The companion reads the thread; the AI classifies the reply | F3 |
| 10. Answer, propose times | Person | The AI writes the answer with times from the owner's calendar; a stricter gate approves | F4 |
| 11. Meeting booked | Person records MEETING | The calendar confirms; the system records MEETING and tells the owner | F4 |

## The automatic gate (binding, F1)

A draft is auto-approved only when ALL of these hold at the moment of approval, each re-checked by the server (never trusted from a client or from the AI):

1. Autopilot is ON for the organization and not paused or killed; the LinkedIn companion is on and not paused.
2. The six existing draft checks (V1 to V6, and V7 for follow-ups) passed on this exact version; the facts it cites come from the stored evidence.
3. The reader-score band is at least the organization's minimum (default HIGH, which already means overall 75 or more and the lowest of the five readers 60 or more: `PERSONA_BAND_THRESHOLDS`). The band and score are computed by code from the ratings (CR-014), never taken from the AI.
4. The company is not suppressed, blocked, on hold or a record that needs a consent confirmation; the contact is not unsubscribed; the 90-day re-request block and the other CR-016 rules hold.
5. The daily caps hold (drafts per month 200, messages per day, requests per day: the CR-016 numbers, never raised by Autopilot).
6. For a reply: the stricter reply gate in F4.

A draft that fails the gate is NOT sent and does NOT wait forever: it is shown in Approvals as "Held by the automatic check" with the plain reason, and the person may approve it by hand or the AI may rewrite it (existing "Write again", limited to 2 automatic rewrites per company).

## Safeguards (binding)

- Autopilot is OFF by default and is switched on by an Admin only, with a typed confirmation that names what it does. Every switch and setting change is audited.
- One master kill switch (the CR-016 one) and one Autopilot pause. A pause stops new automatic approvals and queueing at once; tasks already claimed finish.
- Automatic pause (server-side) on: any NEEDS_PERSON, three failures in a row, a restriction or challenge notice, an unknown delivery, a complaint-like reply, a rate-limit message. The owner is told in the bell and on Home; resuming is a person's action.
- A daily summary for the owner (numbers only: found, researched, contacted, accepted, replies, meetings, held, stopped). It is not an approval step.
- Every automatic action carries an actor kind "autopilot" in the audit (ids, counts, check results; never a name, link, message text or reply text).
- The replies' text is personal data: stored only as long as needed to answer (default 30 days after the thread ends), never in logs, audit rows, bell items or Home; the retention job and the objection runbook cover it (M6).

## Phases (each needs its own review and live tests)

| Phase | Scope | Builds on | Needs from the owner |
|-------|-------|-----------|----------------------|
| **F1 Autopilot core** | Settings (off by default), the automatic gate and system approval, auto-queue, auto follow-up, the pipeline driver (auto-discover, auto-confirm, auto-research, auto-draft within caps), Autopilot screens (settings, held drafts, daily summary), notices | CR-015, CR-016 E1 to E4 | Thresholds (defaults above), numbers per day |
| **F2 Contact finder** | Companion task FIND_CONTACTS (people search with ICP titles, reads result cards only), server picks the best match, contact source "companion search", search limits, mock people-search page, rehearsal | F1, E3 | The search limit per day (proposed 15) |
| **F3 Reply reading** | Companion task CHECK_REPLY (reads the contact's new messages in the thread), reply storage with short retention, classifier (interested, question, not now, not interested, unsubscribe, complaint, other), suppression on unsubscribe, mock conversation page | F2 | Retention days (proposed 30) |
| **F4 Replies and meetings** | AI reply writer, the stricter reply gate, auto-send of replies, proposed times from the owner's availability, meeting records and the booking confirmation, MEETING outcome set automatically, Home meetings, hand-over to a person for anything the AI must not answer | F3 | The availability source (OPEN: Google Calendar free/busy, or Cal.com, or a plain booking link), the owner's calendar connection |
| **F5 Hardening** | Independent security review, live tests, the owner's rehearsal on a real account, first week at small numbers (searches 3, requests 3, messages 3 a day), daily-summary check | all | The owner runs the rehearsal and the first live day |

## Open decisions (defaults proposed; the owner answers before the phase that uses them)

1. Reader threshold: minimum band HIGH (overall 75 and lowest reader 60) (F1).
2. Numbers per day for the first week: 3 searches, 3 connection requests, 3 messages; then the CR-016 defaults (F5).
3. Which replies the AI must hand to a person: complaints, legal or privacy words, price or contract negotiation, anyone asking "are you a bot", anything in a language other than English (F3, F4).
4. How many AI reply turns per thread before a person is told (proposed 4) (F4).
5. Availability source and booking link (F4).
6. Whether Germany stays excluded from Autopilot (proposed: yes, until consent handling is decided) (F1).
7. Reply text retention: 30 days after the thread ends (F3).

## Risks (the honest list)

- **LinkedIn restricts or closes the account.** Searching people and reading threads by automation is the most commonly detected behaviour; the limits, the first-week small numbers, the automatic pause and the rehearsal reduce it and cannot remove it. This is the owner's and the founder's accepted risk (CR-016 and now CR-018).
- **A wrong claim goes out unreviewed.** The checks verify each cited fact against stored evidence and the reader score is advisory AI judgement; neither can guarantee that a message is right. The gate holds drafts that fail; it cannot see what it was not built to check. The daily summary and the held list are the owner's window.
- **The AI answers a reply badly** (a promise, a price, a wrong time). The stricter reply gate and the hand-over list are the control; a reply that includes a price, a contract term or a promise is always handed to a person.
- **Personal data.** Search result cards and reply text are personal data collected from LinkedIn; the founder's legal view must cover it (the owner reports one exists for CR-016; whether it covers searching and reading replies is to be confirmed in writing).
- **Loops.** Two automatic systems answering each other, or a thread that never ends: the turn limit and the stop on unsubscribe, complaint and "are you a bot" prevent it.

## Acceptance cases (to be written with the phase; titles only)

AC-AP-1 off by default and Admin-only switch; AC-AP-2 the gate approves only when every check passes and each check can block alone; AC-AP-3 a held draft is never sent; AC-AP-4 Germany and blocked companies never auto-approved; AC-AP-5 caps hold under concurrency; AC-AP-6 every automatic approval is audited without text; AC-AP-7 automatic pause on NEEDS_PERSON; AC-AP-8 pipeline driver respects discovery and research caps; AC-AP-9 FIND_CONTACTS picks by ICP title and never stores more than the card fields; AC-AP-10 unsubscribe in any wording suppresses at once; AC-AP-11 reply text never appears in logs, audit, bell or Home; AC-AP-12 hand-over list always reaches a person; AC-AP-13 the meeting is recorded only on the calendar's confirmation; AC-AP-14 rehearsal of every new task clicks and sends nothing; AC-AP-15 scan rules keep the product from any send path other than the companion.

## Code map (F1)

What stands between today's code and a system actor (guards, tests that pin the human rule, the smallest safe design): `project-docs/cr018/f1-code-map.md` (read-only investigation, 2026-12-16). The API and fixed words of F1 are in `lib/contracts/autopilot.ts`.

## F1 review decisions (2026-12-16)

An independent read-only review of the F1 build found no way to approve a draft without a person or a passing gate. It found gaps; these are the coordinator's decisions (the owner can change any of them):

1. **No automatic follow-up until reply reading exists (F3).** A prospect who answered or said stop on LinkedIn would otherwise still get an auto-approved follow-up, which breaks the rule that a stop means nothing more is sent. `AUTOPILOT_REPLY_CHECK_READY` is false in the contract; F3 turns it on with the companion's reply check. A person can still write a follow-up by hand.
2. **Autopilot releases only drafts it asked for itself.** A draft a person requested or edited keeps the usual hand approval. Without this, a Reviewer's new version could go out within a minute.
3. **Pause or Off cancels messages and requests that are queued but not yet picked up by the companion** (not the server's own connection checks). A task the companion already holds is finished. After Resume the next pass queues the approved drafts again.
4. **The release step checks the gate again itself** and takes no facts from its caller. A new reason `RESEARCH_NEEDS_LOOK` holds a draft whose research was flagged for instruction-like text or redone after the message was written.
5. **The monthly 200-draft limit applies when a draft is written**, not when it is released (a draft that exists is never held because the month is full).
6. **A new scan rule S23 pins the system-approval path** to named files, so a new caller makes the scan fail.

## Owner decision: meeting times (2026-12-16)

**Booking link first, Google Calendar later.** In phase F4 the AI that answers replies shares the owner's booking link (Cal.com or Calendly: one link the owner pastes into the settings, https only, shown to the owner before use) instead of proposing exact free times. A meeting counts as booked when the prospect says so in the reply or the owner records it (a calendar notification is not read in F4a). A later change request (F4b) adds Google Calendar (free/busy read-only, a stored login for the owner's calendar, so it needs its own security design) so the AI can propose exact times. Until F4b no calendar login is stored anywhere. The settings field for the link is part of the F4 contract.

## F2 to F4 design addendum (2026-12-16; owner: "start phases F2 to F4 in parallel")

Built in one go by layer (companion, back end A = F2 and F3, back end B = F4, screens, security, QA), against these contracts written by the coordinator: `lib/contracts/linkedin.ts` (task kinds FIND_CONTACTS and CHECK_REPLY, `PersonCard`, `IncomingMessage`, `doneShapeFitsKind`, search and reply-check limits, contact `source` and `do_not_contact`), `people.ts` (the people-search rules and `pickBestCard`), `replies.ts` (classes, hand-over reasons, reply states, AI answer shapes, answer rules A1 to A10, audit names, retention), `meetings.ts` (`normalizeBookingLink`), plus additions to `autopilot.ts` (settings `find_contacts`, `read_replies`, `answer_replies`, `booking_link`; hold reasons NO_BOOKING_LINK and REPLY_TURN_LIMIT; day numbers; audit names), `draft.ts` (rules A1 to A10, `reply_to_id`), `status.ts` (DraftSequence 3 = an answer), `notifications.ts` (bell kinds `reply_needs_you`, `meeting_booked`) and `outreach.ts` (`outcome_source`).

Decisions taken in this addendum (each can be changed before the phase ships):
- **Three separate switches, all off by default**, saved by an Admin under Autopilot: find people (F2), read replies (F3), answer replies (F4). Answering needs reading on and a booking link saved. Turning Autopilot on still needs the typed phrase; the three extra switches need no phrase but are audited.
- **Search cards are personal data**: only the one chosen card is kept; the others are discarded in the same step. No card, headline or link is ever written to an audit row, a log, an error or a bell item. The pick is made by code (`pickBestCard`), never by the AI.
- **A reply is read by code first.** Stop words in any wording (English, German, French, Spanish) make the contact `do_not_contact`, suppress the company and close the thread no matter what the AI says. The AI only classifies what the code did not already decide, its answer is checked, and "not confident" hands over.
- **An answer is a draft of sequence 3** (reuses the draft states, the held list in Approvals, the MESSAGE task, the text hash and the limits). Checked by rules A1 to A10 in code, then by the reply gate. It never has a reader score. A person may still approve or reject a held answer by hand, as with any draft.
- **Only INTERESTED and QUESTION replies are answered**, only while the thread has fewer than 4 automatic answers (open decision 4, default kept), and only if nothing in the hand-over list applies (price or contract, legal or privacy, "are you a bot", a complaint, not English, unclear, a special request).
- **Booking link first** (the owner's decision): one https link; the AI shares only that link; no exact times are proposed and no calendar login is stored. A meeting counts as booked when the prospect says so (class MEETING_CONFIRMED) or a person records it. Google Calendar is a later change request with its own security design.
- **Follow-ups depend on a clean recent read.** With `read_replies` on, Autopilot asks for a follow-up only when the contact's conversation was read within the last 24 hours with nothing new since the first message was delivered; with it off, no automatic follow-up (as in F1).
- **Retention**: reply text is removed 30 days after the thread was last active; the class, state and times stay (counts stay true).
- **Germany and blank country stay excluded** from the search, the reading and the answering (a search or a read collects personal data and the consent rule applies).
- Open for the owner before F5 (defaults kept): hand-over list as listed, turn limit 4, search limit 15 a day, retention 30 days, whether the founder's legal view covers searching people and reading replies (to be confirmed in writing).

New files and migrations are written in an isolated copy of the tree and merged into the main tree after the F1 live tests finish; the migrations are applied only after a dry run and the owner's separate yes.
