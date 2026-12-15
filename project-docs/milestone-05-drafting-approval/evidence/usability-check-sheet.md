# M5 usability check: timing sheet (T-M5-U01, issue M5-I3)

> Status: **READY, not yet done.** Prepared 2026-12-15 by the coordinator. A person must do the timing, so no result is claimed here.
> Nothing in this file names a prospect company. The five drafts are listed in the app under Approvals.

## What this measures

The exit criterion says: **median review time under 3 minutes** (180 seconds). One review is one draft: read it sentence by sentence beside its source, look at the reader scores, then decide (Approve, Edit or Reject).

## What is ready

| Item | State |
|---|---|
| Drafts waiting for a person | **5**, each with its reader scores (4 at Medium 55, 1 at Low 54). Each passed checks V1 to V6 |
| Where | The real-mode app on `http://localhost:3055`, screen **Approvals** |
| Account | The demo account of the "Webverse Arena" organization. The email and password are in `D:\stoolgtm-demo-work\demo-user.json` (open the file yourself; the password is not repeated anywhere else). It is an Admin; Admin and Reviewer use the same approval screen |
| Sending | Nothing is sent by the product. Approve only unlocks the copy button |

## How to time

1. Open **Approvals**. Start a stopwatch when you click **Review** on a draft.
2. Read it as you would for real: each sentence, its evidence card, the reader scores.
3. Stop the stopwatch when you click **Approve**, **Reject** or save an **Edit**. Write the seconds below.
4. Do the next draft. Take a break between drafts if you like; only the review time counts.
5. Decide each draft on its merits. A Reject is a valid result and counts as a review.

## Sheet

| # | Draft (as shown in Approvals, top to bottom) | Seconds | Decision | Anything unclear or slow |
|---|---|---|---|---|
| 1 | 1st in the list | | | |
| 2 | 2nd in the list | | | |
| 3 | 3rd in the list | | | |
| 4 | 4th in the list | | | |
| 5 | 5th in the list | | | |

**Median** = the middle value of the five seconds, after sorting them. **Pass** = median under 180.

## Notes for reading the result honestly

- The five drafts use the same offer and the same shape, so later reviews may go faster than a first real review would. Record this if you feel it.
- In development, the same AI (Claude Code) wrote the drafts and rated them, so the reader scores are not independent (M5-I4).
- The facts come from real public websites of five companies, which is what a real review looks like.
- All five show "0 met, 1 not met, 1 unknown" for the ICP check (the industry value is compared with each company's own industry). That is the behaviour listed as an observation in the demo document, not a defect found here.

## When you are done

Send the five numbers and the decisions. The coordinator then records them in `test.md` (row T-M5-U01), updates `validation-report.md` and closes or re-words issue M5-I3. If the median is 180 seconds or more, the result is recorded as it is, with what was slow, and the gate decision stays with the owner.
