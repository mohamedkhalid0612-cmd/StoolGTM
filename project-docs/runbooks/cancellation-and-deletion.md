# Runbook: cancelling an organization and deleting its data

> Milestone 6, requirement FR-CAP-5 and acceptance case AC34 (PRD v2.2). Written 2026-12-17 by WS-SEC. For an Admin of a customer organization and for the operator of the product.

> Screen names in this page (Settings, Cancel organization, Restore) are the design names. The screens were built in parallel with this page: check the words against the final screens before the pilot (issue M6-I07).

## What the customer sees

1. An Admin opens Settings, Cancel organization. The first confirmation is the dialog and its Continue button.
2. The second confirmation is typing the exact phrase `CANCEL MY ORGANIZATION`. A different phrase (other case, extra space) is refused and nothing changes.
3. The organization becomes **read-only for 30 days**. A banner says: "This organization is cancelled and read-only until DATE. You can still export."
4. After the date, everything is deleted except one deletion record.

Only an Admin can cancel or undo. A Reviewer or a Researcher gets "not allowed".

## What happens at the moment of cancelling

In this order (see `lib/server/org-cancel-service.ts`):

1. `cancelled_at` is set to now and `delete_after` to 30 days later, in one step. Two Admins pressing together cancel once.
2. Autopilot is paused (if it was on). It stays paused after an undo, so nothing starts by itself.
3. Every LinkedIn task that no computer holds yet is cancelled with the code `ORG_CANCELLED`. A task a computer already holds is left to finish.
4. One audit row `ORG_CANCELLED` is written (ids and counts only).

Pressing the button again is safe. It finishes what an interrupted cancellation did not and writes no second audit row.

## While it is read-only (30 days)

| What | Behavior |
|------|----------|
| Every write (import, research, draft, approve, settings, lists, members, pairing) | Refused with `ORG_READ_ONLY` and the plain sentence naming the date. One shared guard, so a new route is covered. |
| Reads (companies, drafts, audit log, usage, the cancellation view) | Work as usual. |
| Export of approved drafts | **Works.** This is how the customer takes their work with them. |
| The companion program on the customer's computer | Refused: no heartbeat, no claim, no result. |
| Autopilot and the scheduler | Skip the organization. |
| Sign-in | Works, so the Admin can export or undo. |

Tell the customer: export what you need during these 30 days. Nothing can be exported after deletion.

## Undoing a cancellation

1. An Admin opens Settings, Cancel organization and presses **Restore**. (`POST /api/org/cancel/undo`.)
2. This works only while the 30 days run. After `delete_after` the answer is "too late" and the data is deleted on the next retention run.
3. The organization is active again. **Autopilot stays paused**: the Admin must resume it on purpose.
4. One audit row `ORG_CANCEL_UNDONE` is written.

## Deletion after the date (operator view)

The retention job (`POST /api/privacy/retention`, called by the same scheduler as the Autopilot tick, and also inside the tick) looks for organizations whose `delete_after` has passed.

1. It deletes in **batches** (companies first, a bounded number per run, then the rest). A large organization may take several runs. This is normal.
2. When nothing is left below the organization, it writes **one deletion record**: an audit row `ORG_DELETED` with the organization id as text and counts. No name, no address.
3. Then the organization row is removed. The job never removes the organization unless the record exists. A repeat run adds no second record.
4. The audit rows of the deleted organization stay (the database clears their organization id). They hold ids, counts and dates only.
5. The suppression list and the client list go **with the organization**, because the organization is gone (PRD 5.7: "Deleted with the organization"). They are never deleted while the organization is active.

## Operator checklist (each cancellation)

- [ ] Day 0: confirm the cancellation in the audit log (`ORG_CANCELLED`) and that Autopilot is paused.
- [ ] Day 0: tell the customer the date and remind them to export (drafts CSV) and to keep their own copies.
- [ ] Day 25: remind the customer once that deletion is in 5 days.
- [ ] Day 30 or later: after the scheduler runs, check that the organization no longer appears and that one `ORG_DELETED` row exists for it (search the audit log by action).
- [ ] Record the date of deletion in your own request log. The product keeps only the deletion record.
- [ ] If a customer asks for **earlier deletion**: that is a deletion request, not a cancellation. The owner decides; today the way is to cancel and then wait for the date, because the date is set by the product. (Issue M6-I06: an early-deletion path.)

## If something goes wrong

| Problem | What to do |
|---------|------------|
| A customer cancelled by mistake after the date | Not recoverable from the product. Restore from a Supabase backup only with the owner's decision, and check the backup date first. |
| The scheduler is not running | Nothing is deleted and the organization stays read-only. Run the retention route by hand with the tick secret, or fix the scheduler. |
| The retention run reports a failed step | The result and logs hold only an error kind. Try again; steps are independent and safe to repeat. |
| A write works for a cancelled organization | A defect. Stop the pilot for that route, note the route and report it. The test `tests/acceptance/M6-cancel.test.ts` walks every write route and should have caught it. |
| A customer wants a data copy after deletion | Impossible by design. Say so before the date. |

## Evidence

`tests/acceptance/M6-cancel.test.ts` (live, needs the tick secret for the deletion case) and `lib/server/m6-cancel*.test.ts`, `lib/server/m6-retention*.test.ts` (offline). Scan rules S29 and S32 pin the guard and the "no cleanup deletes the suppression or client list" rule.
