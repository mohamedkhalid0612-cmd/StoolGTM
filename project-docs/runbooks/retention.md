# Runbook: retention (what is kept, for how long, and what removes it)

> Milestone 6, requirement NFR-PRIV-2 and PRD section 5.7 "Data retention". Written 2026-12-17 by WS-SEC. For the operator of the product.
> Periods are in code in `RETENTION_DAYS` (`lib/contracts/governance.ts`); the job is `lib/server/retention-service.ts`.

## The table

| Data | Kept for | Then | Removed by | Never removed |
|------|----------|------|------------|---------------|
| Raw page text | Not stored (memory only during a job) | Not applicable | Nothing to remove | Not applicable |
| Findings (address, time, snippet up to 300 characters) | 12 months (365 days) | Deleted | The retention job | Findings of a company still being used are not exempt: the age is the rule |
| Drafts and approvals | 12 months | Deleted; the audit entry is kept | The retention job (a draft with a live LinkedIn task stays until the task ends) | The audit row |
| Run logs | 24 months (730 days) | Deleted | The retention job | Not applicable |
| Finished LinkedIn tasks | 90 days | Deleted | The retention job | Tasks still waiting or held by a computer |
| Saved contacts not used | 12 months | Deleted | The retention job | A contact marked do-not-contact; a contact with recent use (request, connection change, check, reply check) |
| Reply text | 30 days after the thread was last active | The text is emptied; the class and counts stay | The existing reply purge (CR-018) | Not applicable |
| Company records | While the organization is active; the user can delete any time | Deleted within 30 days of a request | The user, or the erase button for a contact | The companies of an active organization are never removed by age |
| **Suppression list** | While the organization is active | Deleted with the organization | The organization's deletion only | **Never removed by the retention job** |
| **Client list** | While the organization is active | Deleted with the organization | The organization's deletion only | **Never removed by the retention job** |
| **Audit log** | 24 months by the PRD | **Not removed by M6.** The log is append-only. Its 24-month limit is a later item (P1) | Nothing today | Never updated or deleted (rule S30, database triggers) |
| Cancelled organization | 30 days read-only | Everything deleted except one deletion record | The retention job (see the cancellation runbook) | The deletion record |

Where the PRD says "Audit and run logs 24 months", M6 keeps the audit log longer than that on purpose: deleting from an append-only log needs a reviewed database change. This is open issue M6-I03 and is stated to customers as "kept for audit".

## How the job runs

- Entry points: the secret-protected route `POST /api/privacy/retention` (called by the scheduler that calls the Autopilot tick) and the Autopilot tick itself (at most once an hour).
- **Bounded**: each step removes at most one batch (200 rows) per run; deleting a cancelled organization works on at most 3 organizations and 500 companies each per run.
- **Idempotent**: a second run finds only what has aged since. A failed step is logged by error kind and does not stop the others.
- **Output**: counts only (findings, drafts, run logs, tasks, contacts, organizations deleted). When something was removed it writes one audit row `RETENTION_RUN` with the same counts.
- **Privacy**: no name, address or text is ever in the result, the audit row or a log line.

## Operator routine

| When | Do |
|------|----|
| Weekly | Look at the `RETENTION_RUN` rows (Settings, Audit log, filter `RETENTION_RUN`). A week with no rows and old data in the product means the scheduler is not calling the route. |
| After a change to the retention code | Run the offline tests `lib/server/m6-retention*.test.ts` and the live `tests/acceptance/M6-privacy.test.ts`. |
| When a customer asks "how long do you keep X" | Answer from the table above. |
| When the PRD periods change | Change `RETENTION_DAYS` in the contract (coordinator change), the tests and this page together. |

## Checks that keep it honest

- Rule S32: the erase and retention code reaches the database only through a store port, and no code or M6 migration deletes from the suppression or client list without a reviewed marker.
- Rule S30: nothing updates or deletes `audit_events`.
- The live test `M6-privacy` ages a finding, a draft and a contact past their limits, runs the job and checks that the new rows, the suppression list, the client list, the companies and every audit row survive.

## Known gaps

| Gap | Issue |
|-----|-------|
| The audit log is not trimmed at 24 months | M6-I03 |
| The 90-day task rule is proven offline; the live test may not be able to age a finished task (the task guard) | M6-I04 |
| Run log lines are counted by age only; a very large log may need more than one run per day | monitor the counts |
