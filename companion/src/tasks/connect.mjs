/**
 * CONNECT: send the contact one connection request, with NO note (version one carries no text).
 *
 *   Pending already shown         -> DONE / ALREADY_PENDING
 *   Message shown, no Connect     -> DONE / ALREADY_CONNECTED
 *   Connect shown                 -> click Connect; if a dialog asks, click "Send without a note" and nothing else; confirm the page now shows Pending -> DONE / REQUESTED
 *   anything else, or a blocker   -> NEEDS_PERSON with the matching code (login, security check, restriction, limit message, page not as expected)
 *
 * The browser must be on exactly the task's profile page (/in/<slug>) after opening it and again right before every click, and the button must match exactly ONCE (a feed card, a "people also
 * viewed" card or a second button means the program cannot tell which one is the contact's: NEEDS_PERSON / PAGE_NOT_AS_EXPECTED, nothing clicked).
 *
 * A rehearsal opens the profile and reads the buttons, and never clicks Connect or anything in the dialog; it reports REHEARSED.
 * A request can be repeated harmlessly (a second look finds Pending), so an error ends the step with FAILED.
 */
import { detectBlocker } from "../detect.mjs";
import { AMBIGUOUS_NOTE, clickNamed, done, failed, failureCodeOf, guardOutcome, leaseHolds, needsPerson, openProfile, readProfileState, rehearsed, stoppedBy } from "./common.mjs";

/** @param {import("./common.mjs").StepContext} ctx @returns {Promise<import("./common.mjs").StepOutcome>} */
export async function runConnect(ctx) {
  const { port } = ctx;
  try {
    const blocker = await openProfile(ctx);
    if (blocker) return stoppedBy(ctx, blocker);

    const state = await readProfileState(port);
    if (state.ambiguous) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", AMBIGUOUS_NOTE);
    if (state.pending) return done(ctx, "ALREADY_PENDING", "A connection request is already pending for this contact.");
    if (!state.connect) {
      if (state.message) return done(ctx, "ALREADY_CONNECTED", "This contact is already connected.");
      return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", "A person is needed: the profile shows none of Connect, Pending or Message. Look at the browser window that stays open. Nothing was done.");
    }

    if (ctx.rehearse) return rehearsed("the Connect button is there. A real run would click Connect and then 'Send without a note'. Nothing was clicked.", { outcome: "DONE", code: "REQUESTED" });
    if (!leaseHolds(ctx)) return failed(ctx, "LEASE_LOST", "The time for this task ran out before the request was sent. Nothing was clicked.");

    await clickNamed(ctx, "connectButton");
    const afterConnect = await detectBlocker(port, { allowOrigin: ctx.allowOrigin ?? null });
    if (afterConnect) return stoppedBy(ctx, afterConnect);

    const dialog = await port.read(["sendWithoutNoteButton", "pendingButton"]);
    if (dialog.sendWithoutNoteButton.visible) {
      await clickNamed(ctx, "sendWithoutNoteButton");
      const afterSend = await detectBlocker(port, { allowOrigin: ctx.allowOrigin ?? null });
      if (afterSend) return stoppedBy(ctx, afterSend);
    } else if (!dialog.pendingButton.visible) {
      return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", "A person is needed: after Connect the page showed neither the 'Send without a note' button nor Pending. Look at the browser window that stays open.");
    }

    const confirmed = await port.read(["pendingButton"]);
    if (confirmed.pendingButton.visible) return done(ctx, "REQUESTED", "The connection request was sent.");
    return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", "A person is needed: the request was clicked but the page does not show Pending. Look at the browser window that stays open.");
  } catch (error) {
    const guard = guardOutcome(ctx, error);
    if (guard) return guard;
    return failed(ctx, failureCodeOf(error), "The step stopped because of an error in the browser. Nothing more was done.");
  }
}
