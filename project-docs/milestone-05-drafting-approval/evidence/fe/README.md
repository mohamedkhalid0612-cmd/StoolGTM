# WS-FE M5 evidence: approval screens

Mock mode (`NEXT_PUBLIC_UI_MOCK=1`, `NEXT_PUBLIC_UI_MOCK_SIGNED_IN=1`, seed `?mock-seed=approvals`), pages opened in the built-in browser pane of the Claude desktop app at viewport widths 1280, 768 and 375 px. The pictures are scaled to about 800 px wide, so the 1280 ones are smaller than the page really was.
The dev server was `next dev --webpack` on port 3077 (the worktree's `node_modules` is a junction, which Turbopack cannot follow).

Sample drafts in the seed (`lib/ui/mocks/drafts.ts`): Northwind (clean, version 2, version 1 rejected), Lumen (instruction-like text on its website), Falke (Germany), Dunmore (self-approval and research updated), Guesswork (needs a person), Brightfield (approved), Kestrel (copied or exported), Marlow (202 path, waits for the AI step), Oakmere (201 path).

## What each file shows

| File | What was seen |
|------|---------------|
| `queue-all-1280`, `queue-all-768`, `queue-all-375` | The queue: filters All 4, Warnings 2, Germany (DE) 1; four drafts, longest waiting first, score in words, flags (DE consent, Warnings, Instruction-like text), waiting time, a Review button; at 375 px each draft is a card; no horizontal scroll at 375 |
| `queue-empty-1280` | Nothing waiting: plain sentence and a "Go to companies" button |
| `approval-sentence-links-to-source-1280` | Pointing at sentence 1 lights up the Source 1 card on the right (keyboard focus on a source link does the same; the focus ring on "Source 1" is visible) |
| `approval-german-consent-box-approve-off-1280`, `-768` | Germany: the consent box with the contract wording, Approve off, the reason shown under the buttons |
| `approval-german-consent-ticked-approve-on-1280` | Same draft after ticking the box: Approve on, reason gone |
| `approval-german-top-768` | Top of the German draft at 768 px with the "This company is in Germany" banner |
| `approval-warning-instruction-like-text-1280`, `-375` | Warning that text on the company's website looked like instructions and was ignored |
| `approval-needs-resolution-1280` | Needs a person: not ready for review, failed checks written beside the sentence, no Approve |
| `approval-approved-1280`, `approval-approved-copy-actions-1280` | Approved: Revoke approval, Copy email, Copy for LinkedIn, Export CSV; the footer reminder; no send button |
| `approval-exported-1280` | Copied or exported: the approval can't be revoked, copying again is allowed |
| `approval-decision-buttons-375` | Reject, Edit, Approve stacked on a phone, with the key hints R, E, A |
| `edit-form-1280` | Edit form: subject, one row per sentence (kind, text, the facts it may cite), "Saving makes version 3 and checks it again" |
| `edit-failed-nothing-saved-1280` | An edit with a number that is not in the quote: "Your changes were not saved", the plain reason, version 2 still current |
| `edit-failed-two-reasons-1280` | After the contract was pinned (2026-12-10): one sentence with two failures shows two plain lines, "Sentence 1: A number in this sentence does not appear in the quote it cites." and "Sentence 1: An email address can't be added to the message."; the rule codes ("V3:", "V5:") the server sends are not shown; version 2 is still current |
| `company-card-reviewer-only-write-off-1280` | Company page as a person who holds only the Reviewer role: "Write a draft" is off and the reason is under it: "Only a researcher or admin can write a draft. You can read drafts and decide on them." (PRD 5.2) |
| `approval-researcher-view-only-german-1280` | Researcher: "View only" banner, Reject, Edit and Approve off with the reason, consent box off |
| `company-card-no-draft-researcher-1280` | Company page card "Draft message" with no draft yet, as a Researcher (may write, may not decide) |
| `company-card-waiting-for-ai-1280` | After "Write a draft" on Marlow (202 answer): "Waiting for the AI step", the development hint and the task id |
| `company-card-draft-written-1280` | The same page after the task was answered: "Version 1 is written", Open the draft, Write again |

## Also checked in the browser (no picture)

- Edit saved as version 3: moved to the new version with "Saved as version 3"; the list then showed versions 3, 2 and 1.
- Keys `E`, `K`, `R` and `A` worked on the approval view; `K` moved to the previous draft in the queue order. That the keys do nothing while typing in a field, with Ctrl, Meta or Alt held, or while a dialog is open is covered by the unit tests of the shortcut rule, not by a browser run.
- Dunmore showed "You asked for this draft" (self-approval, F8) and "The company was researched again after this draft was written".
- Brightfield (approved) on the company page: "Write again" is off and the reason is shown.
- As a Reviewer-only person, clicking the dimmed "Write a draft" on Oakmere did nothing: no request, no waiting state, the company still had 0 drafts.
- 375 px: no horizontal page scroll on the queue and on the Lumen approval view (`scrollWidth` equal to the width, no element wider than the screen).
- Buttons found on the approval view: Reject, Edit, Approve, Revoke approval, Copy email, Copy for LinkedIn, Export CSV, version links. There is no send button and no bulk button anywhere.

## Not covered

- No axe run for these screens (the M4 evidence had one); no real screen reader test.
- Error state of the queue is covered by the markup test, not by a picture.
- Not every state at every width: 768 and 375 have the queue, the Germany draft and the warning; the other states are at 1280.
- Real routes (`/api/drafts/**`) were not used: they are built in parallel by WS-BE. Mock shapes follow `lib/contracts/draft.ts` as pinned in coordinator commit 58798ca (answers, CSV body, failed-edit fields, `counts.warnings`); whether the real routes match is not checked here.
- The orange "Insight" pill is the Next.js dev overlay. The browser console shows a Next dev error "Could not validate that a segment in your UI has instant navigation" (dropped segment `app/(ui)/(protected)/(app)/layout.tsx`); it appears on the old `/companies/[id]` page as well, so it does not come from the M5 code.
