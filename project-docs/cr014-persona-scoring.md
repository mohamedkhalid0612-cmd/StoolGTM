# CR-014: Persona scoring of a drafted message (advisory)

Status: **APPROVED by the owner on 2026-12-11** (decision P-42: P1 to P10 as written). The contract is written and tested on branch `coord/cr014-persona-contracts` (not merged, not pushed). The five workstreams build from it. The migration is applied only after a separate yes. Raised by the owner on 2026-12-11.

Binding for every session that works on CR-014. Read `lib/contracts/persona-score.ts` first: the rubric, the numbers and the checks are in code there.

## 1. What the owner asked for

"A drafted message should be scored with 5 different personas so the owner can have confidence before sending it to the customer."

## 2. What we build

When a draft has passed the six validator rules, five likely readers of the message at the prospect company each rate it. The Reviewer sees the five readers, their ratings and comments, one overall score and a confidence band (High, Medium or Low) beside the draft before deciding.

It is a **confidence aid for the human decision, not a gate**. Approve, Edit, Reject, Copy and Export work exactly as in M5, whatever the score is, and nothing is sent by the product.

## 3. Decisions (the coordinator's recommendations; the owner confirms or changes each)

| # | Decision | Why |
|---|----------|-----|
| P1 | **Personas are likely readers of the message at the prospect company** (PRD W9a, §13.7), five of them, job titles only. The roles come first from the ICP's `decision_roles` (the owner already approved them); the AI fills any missing places from the company's facts and marks them `role_from: "AI"`. Every persona is an AI hypothesis. No names, no personal data. | Matches the PRD and the privacy rules (company level, roles only). Reuses what the owner already reviewed. |
| P2 | **A fixed rubric of four questions**, each rated 1 to 5 by every persona: Relevance (does it matter to my job now), Clarity (do I understand the offer after one read), Trust (specific and honest, not generic or pushy), Action (is the next step small enough to take). | The PRD asks for "a defined, tested scoring rubric" before persona scoring. Four questions keep it testable and fast to read. |
| P3 | **Every number is computed by code.** The AI returns the five profiles, the ratings and one comment each. A persona's score (0 to 100), the overall score (the mean), the lowest score and the band are computed in `computePersonaResult`. Any score the AI adds is ignored. | Rules live in code, not in a prompt (PRD §13.3). |
| P4 | **Advisory only.** No gate on Approve. Band: **High** needs overall at least 75 and lowest at least 60; **Medium** needs overall at least 55 and lowest at least 40; otherwise **Low**. A Low band shows a plain warning. The numbers are defaults and sit in one constant; a minimum-score gate (PRD W8) stays the owner's later decision. | The owner wants confidence, not another blocker. One very unhappy reader stops a good average from being High. |
| P5 | **Automatic after a draft is ready, and again for every new version.** Up to 3 scorings per version (1 automatic and 2 asked for by a person). Researcher, Reviewer or Admin may ask again. | Matches "if a message is drafted, it is scored". The cap stops a click-until-it-looks-good loop and limits AI use. |
| P6 | **The score belongs to one draft version.** An edit is a new version and is scored again; the old version keeps its score. If scoring is pending or fails, the draft is unaffected and shows "not scored yet". | Never a stale score on a changed text. |
| P7 | **Honest wording.** Beside every result: "An AI estimate made from this company's public facts and your ICP. It is not a prediction of replies, and it does not replace your decision." | The score is a hypothesis, not a measured reply rate. Saying so is part of the feature. |
| P8 | **A high score never rescues an invalid draft.** Only drafts in DRAFT_READY, EDITED or APPROVED are scored; NEEDS_RESOLUTION, REJECTED, VOIDED and the rest never are (PRD §13.7). | The PRD safety control. |
| P9 | **Out of scope:** several drafts per company with highest-score selection (PRD W11), editable personas, a minimum-score gate, learning from real replies (PP8), a different AI model as the judge. Each is a later change request. | Keeps this change small and safe. |
| P10 | **Known limit, stated up front:** the same AI family writes the draft and plays the readers, so scores lean optimistic. The scorer is a separate task with a sceptical instruction, the thresholds are conservative, and the label says "estimate". Calibration against real replies is a later step. | Honest about what the score can and cannot tell the owner. |

## 4. Flow

1. A draft reaches DRAFT_READY (validated). The server starts one persona-scoring job for that version (audit `PERSONA_SCORE_REQUESTED`).
2. The job input is built by the server: the draft text, the facts it cites (verified or registry only, injection-flagged quotes dropped), the company name, domain and country, the selected offer, and the ICP's decision roles, pain points and objections. Company level only.
3. The AI returns `PersonaScoreProposal`. Code validates it (five readers, different roles, four ratings each, a comment). If it is invalid, one retry with the reasons; a second failure stores `FAILED` and the draft is unaffected.
4. Code computes the numbers and the band, stores the result against the draft version, and writes `PERSONA_SCORE_READY` (or `PERSONA_SCORE_FAILED`).
5. The approval view shows the five readers, the ratings, the comments, the overall score and the band. The queue shows a small band chip.

In development the AI step is a task in the file queue (kind `persona_score`, like drafts), so the owner sees one more waiting step per draft. In production it is one API call.

## 5. API (full shapes in `lib/contracts/persona-score.ts`)

| Route | Who | Answer |
|-------|-----|--------|
| `GET /api/drafts/[id]/persona-scores` | all roles that can read the draft | `PersonaScoreView` (404 for another organization) |
| `POST /api/drafts/[id]/persona-scores` | Researcher, Reviewer or Admin | 201 `PersonaScoreView`, or 202 `PersonaScorePending` in development; 409 CONFLICT if the draft is not scoreable or a scoring is pending; 429 RATE_LIMITED after 3 scorings of that version |
| `GET /api/drafts/persona-scores/[taskId]` | same as the POST | `PersonaTaskStatus` |

`DraftView` and `DraftQueueItem` gain one OPTIONAL field, `persona` (state, band, overall), so older answers still parse.

## 6. Data and security (WS-SEC reviews)

- New table `draft_persona_scores` (draft id, organization, draft version, attempt, state, result, failure, prompt version, requested by, times). **New migration file only; applied only after the owner's yes** (dry run first).
- Row security like `drafts`: **deny by default, no user read policy; reads go through the server.** A guard trigger makes a READY result immutable. The service role writes.
- The AI has no tools and cannot change a state. Draft text and quotes are untrusted data in the prompt; the answer is checked against the schema and a poisoned answer can only produce ratings.
- The audit log holds ids, version, attempt, band and overall only, never the draft text, a persona's words or a role.
- No personal data in or out: roles only. A role with an email address, digits or more than six words is refused.

## 7. Workstreams

| Workstream | Builds |
|------------|--------|
| WS-AI | Prompt `persona-v1` and `parsePersonaAnswer` (schema error to a plain reason), a mock scorer with deterministic ratings, the dev-queue kind `persona_score` in `scripts/ai-tasks.mjs`, and the seam file `lib/server/persona-seam.ts` |
| WS-BE | Migration, `lib/server/persona-service.ts` (start, finalize, retry once, rate limit, version binding), the three routes, the automatic start after `DRAFT_VALID` and after an edit, the `persona` summary in the queue and the approval view, audit |
| WS-SEC | Row security and the guard trigger for the new table, cross-organization tests, injection tests, "no text in audit", "scoring never changes a draft state or blocks Approve" tests |
| WS-FE | A panel in the approval view (five readers, ratings, comments, overall, band, the label, the Low warning, a "Score again" button with the count left, pending and failed states), a band chip in the queue, plain wording, keyboard and screen reader support |
| WS-QA | Acceptance cases PS-AC1 to PS-AC16 below, plus a live-data check once the owner applies the migration |

## 8. Acceptance cases

1. Exactly five readers with different roles are stored for a scored draft.
2. Every reader has one rating per criterion, whole numbers from 1 to 5.
3. Every number shown is computed by code; a score or band returned by the AI is ignored.
4. The band needs both the overall and the lowest score (boundaries 75/60 and 55/40).
5. Only a validated draft is scored; NEEDS_RESOLUTION, REJECTED and VOIDED drafts are refused (409).
6. Advisory: Approve, Edit, Reject, Copy and Export work when the score is missing, pending, failed or Low.
7. A Low band shows the warning; any other band does not.
8. The honesty label is on every result.
9. An edit creates a new version that is scored again; the old version keeps its score and cannot be scored by mistake.
10. The fourth scoring of one version is refused (429).
11. Another organization's draft is a 404 for the score as for the draft.
12. No draft text, persona wording, role or quote is in the audit log.
13. An injection phrase in a quote or the draft cannot change a number beyond the ratings; an invalid AI answer ends FAILED and leaves the draft unchanged.
14. No personal data: a role with an email address or digits is refused; the job input has no contact fields.
15. Permissions: all roles read; Researcher, Reviewer and Admin may score; the guard blocks writes from a signed-in user.
16. Scoring never changes a draft state, never sends and never rejects (no path to SENT).

## 8a. Later change: Write again below High (P-44, owner decision 2026-12-14)

- The panel shows a "Write again" box when the last finished scoring of the version is Medium or Low and no new scoring is running. It names the rubric questions the readers rated lowest, with their averages, and writes a new version of the draft (the same request, roles, states and confirmation as Write again on the company page). It is offered on the newest version only, to a Researcher or Admin; the server decides every time.
- The next draft job carries `reader_feedback` (prompt `draft-v3`): the questions that averaged below 4 of 5, lowest first, or the single lowest one. Code computes it from the stored result (`lib/domain/reader-feedback.ts`); no reader comment or role reaches the draft prompt.
- P4 still holds: the box is advice. Approve, Edit and Reject are drawn and gated exactly as before (the advisory tests still check this), and the version on screen stays as history.

## 9. What the owner may still change

The design is approved. These stay open to change later:

- Confirm P1 to P10 as written, or change any of them. The most likely changes: the band numbers (P4), the number of scorings per version (P5) and whether a Low band should later block Approve (W8).
- Two things stay open from earlier and are not part of this change: the paragraph breaks in copy and export, and decision 12 (a copy moves a draft to EXPORTED).
