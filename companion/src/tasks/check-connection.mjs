/**
 * CHECK_CONNECTION: find out whether a pending request was accepted. Opens the profile and reads ONLY which of Connect, Pending and Message is shown. It never clicks anything, so a
 * rehearsal and a real run do the same thing (a rehearsal reports REHEARSED instead of the answer).
 *
 *   Pending shown                 -> STILL_PENDING
 *   Connect shown (no Pending)    -> NOT_CONNECTED   (declined, withdrawn or expired: no request is out any more)
 *   Message shown, no Connect     -> ACCEPTED
 *   none of the three             -> UNKNOWN
 *   a blocker                     -> NEEDS_PERSON with the matching code
 *   not on the task's profile page (a feed, a search page, another person), or a button that matches more than once -> NEEDS_PERSON / PAGE_NOT_AS_EXPECTED: never an answer about the contact
 */
import { AMBIGUOUS_NOTE, done, failed, failureCodeOf, needsPerson, openProfile, readProfileState, stoppedBy } from "./common.mjs";

/** @param {import("./common.mjs").StepContext} ctx @returns {Promise<import("./common.mjs").StepOutcome>} */
export async function runCheckConnection(ctx) {
  try {
    const blocker = await openProfile(ctx);
    if (blocker) return stoppedBy(ctx, blocker);

    const state = await readProfileState(ctx.port);
    if (state.ambiguous) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", AMBIGUOUS_NOTE);
    if (state.pending) return done(ctx, "STILL_PENDING", "The request is still pending.");
    if (state.connect) return done(ctx, "NOT_CONNECTED", "The contact is not connected and no request is pending.");
    if (state.message) return done(ctx, "ACCEPTED", "The contact accepted the request.");
    return done(ctx, "UNKNOWN", "The profile shows none of Connect, Pending or Message, so the program could not tell.");
  } catch (error) {
    return failed(ctx, failureCodeOf(error), "The step stopped because of an error in the browser. Nothing was done.");
  }
}
