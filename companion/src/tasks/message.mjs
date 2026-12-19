/**
 * MESSAGE: type the approved text into the message box and press Send, then confirm that the message appears in the conversation.
 *
 * THE ORDER (binding):
 *   1. BEFORE ANYTHING ELSE the SHA-256 of the text the dashboard handed out is compared with the `text_hash` it handed out. A text that does not match is never typed: nothing is opened.
 *      Next, the local record of sent messages (sent-tasks.log, ids only) is looked at: a task whose id is in it was sent from this computer before and is NEVER sent again (NEEDS_PERSON /
 *      DELIVERY_UNKNOWN, no page is touched).
 *   2. The profile is opened and looked at (a blocker stops the step; so does a browser that is not on exactly the task's profile page). Messaging requires both Message and a first-degree marker.
 *   3. The Message button opens the box (on the real LinkedIn: a full messaging page, 2026-12-16, that builds itself after the click, so the program looks for the box a fixed number of times); the box
 *      must be there, match exactly once, and be EMPTY (a half-written message of the person's own is never mixed with ours). The page must also be a conversation with THIS contact: the profile page
 *      itself (a pop-up box), or a messaging page whose one-to-one card links to the contact's profile (common.mjs `inConversationOf`). Any other page or person stops it before anything is typed.
 *   4. The lease is checked, the text is typed, and the box is read back: it must hold exactly the approved text.
 *   5. The lease is checked once more, the browser must still be in the contact's conversation and the Send button must match exactly once, the task id is appended to the local record, then Send is pressed.
 *   6. The message must appear as a new message of the person's own in the conversation.
 * Before EVERY click and before typing the browser must be on the task's profile page (for the Message button) or in the contact's conversation (for the box and Send), and the element must match
 * exactly once (see common.mjs); otherwise NEEDS_PERSON / PAGE_NOT_AS_EXPECTED.
 *
 * THE SEND RULE (binding, from the security review): once the Send action has been performed (it is marked before the click, because a click that throws may still have gone through), the
 * program reports ONLY
 *     DONE / DELIVERED   (the message is visible in the conversation; the echoed `text_hash` is the one the dashboard sent), or
 *     NEEDS_PERSON / DELIVERY_UNKNOWN   (anything else: not visible, an error, a timeout),
 * never FAILED, never a retry, never a second Send for the same task. A lease that ran out BEFORE Send is FAILED / LEASE_LOST and nothing is sent. A rehearsal never types and never presses Send.
 */
import { createHash } from "node:crypto";
import { SHA256_HEX_RE, MESSAGE_MAX_CHARS } from "../protocol.mjs";
import { TIMING } from "../selectors.mjs";
import { detectBlocker } from "../detect.mjs";
import { AMBIGUOUS_NOTE, clickNamed, done, failed, failureCodeOf, guardBeforeConversation, guardOutcome, inConversationOf, leaseHolds, needsPerson, openProfile, readProfileState, rehearsed, stoppedBy, typeInConversation, verifyOutreachProfile } from "./common.mjs";

export const sha256Hex = (text) => createHash("sha256").update(text, "utf8").digest("hex");

const normalize = (s) => s.replace(/\s+/g, " ").trim();
const lastOf = (texts) => (texts.length === 0 ? null : texts[texts.length - 1]);

const NOT_THE_CONTACTS_CONVERSATION_NOTE =
  "A person is needed: the page that opened is not a conversation with this contact (LinkedIn showed another page or another person, or the card that names the person is missing), so nothing was typed or sent. Look at the browser window that stays open.";

/**
 * The Message button opens a new page that builds itself after the click: look for the message box a fixed number of times, a fixed time apart, with the same blockers on every look
 * (no random timing). Returns the blocker that stopped it, or null; the box state of the last look is in `seen`.
 * @returns {Promise<{ blocker: null | { code: string, reason: string }, seen: Record<string, import("../browser-port.mjs").ElementState> }>}
 */
async function waitForBox(ctx, names) {
  const allowOrigin = ctx.allowOrigin ?? null;
  let seen;
  for (let look = 1; ; look += 1) {
    seen = await ctx.port.read(names);
    if (seen.messageBox.visible || look >= TIMING.boxPolls) return { blocker: null, seen };
    await ctx.sleep(TIMING.boxPollMs);
    const blocker = await detectBlocker(ctx.port, { allowOrigin });
    if (blocker) return { blocker, seen };
  }
}

/** Best effort: empties the message box (only ever after the program itself typed into it, never over a person's text). Guarded like any other typing. */
async function clearBox(ctx) {
  try {
    await typeInConversation(ctx, "messageBox", "");
  } catch {
    /* the window stays open for the person; nothing more to do */
  }
}

/** The message counts as delivered when the last of the person's own messages is the text and it is NEW: there are more of them than before, or the last one was another text before. */
function appearedAsNew(own, before, text) {
  const last = lastOf(own.texts);
  if (last === null || normalize(last) !== normalize(text)) return false;
  return own.count > before.count || normalize(before.last ?? "") !== normalize(text);
}

/** @param {import("./common.mjs").StepContext} ctx @returns {Promise<import("./common.mjs").StepOutcome>} */
export async function runMessage(ctx) {
  const { port, task } = ctx;
  const text = task.text;
  let typed = false;
  let sendAttempted = false;
  try {
    // 1. The integrity check comes before anything else: no page is opened for a text that does not match its hash.
    const hash = task.text_hash;
    if (typeof text !== "string" || text.length === 0 || text.length > MESSAGE_MAX_CHARS || typeof hash !== "string" || !SHA256_HEX_RE.test(hash) || sha256Hex(text) !== hash) {
      return failed(ctx, "UNEXPECTED_ERROR", "The text the dashboard handed out does not match its hash, so nothing was opened, typed or sent.");
    }
    if (!ctx.sentLog) return failed(ctx, "UNEXPECTED_ERROR", "The program has no record of the messages it sent, so nothing was opened, typed or sent.");
    if (await ctx.sentLog.has(task.task_id)) {
      return needsPerson(
        ctx,
        "DELIVERY_UNKNOWN",
        "A person is needed: this program already pressed Send for this task once, so it will not send it again. Open the conversation on LinkedIn. If the message is there, mark the draft as sent in the dashboard. Nothing was opened, typed or sent now.",
      );
    }

    // 2. The profile.
    const blocker = await openProfile(ctx);
    if (blocker) return stoppedBy(ctx, blocker);
    const unqualified = await verifyOutreachProfile(ctx);
    if (unqualified) return unqualified;
    const state = await readProfileState(port);
    if (state.ambiguous) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", AMBIGUOUS_NOTE);
    if (state.connect || state.pending || (state.message && !state.connected)) {
      return needsPerson(ctx, "MESSAGE_BOX_NOT_FOUND", "A person is needed: the profile does not show this contact as connected, so no message was written. Look at the browser window that stays open. Nothing was sent.");
    }
    if (!state.message) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", "A person is needed: the profile shows none of Connect, Pending or Message. Look at the browser window that stays open. Nothing was sent.");

    // A rehearsal opens the box to prove that it is there, and stops: it never types and never presses Send.
    if (ctx.rehearse) {
      await clickNamed(ctx, "messageButton");
      const afterOpen = await detectBlocker(port, { allowOrigin: ctx.allowOrigin ?? null });
      if (afterOpen) return stoppedBy(ctx, afterOpen);
      const waited = await waitForBox(ctx, ["messageBox", "sendMessageButton"]);
      if (waited.blocker) return stoppedBy(ctx, waited.blocker);
      const opened = waited.seen;
      if (!opened.messageBox.visible) return needsPerson(ctx, "MESSAGE_BOX_NOT_FOUND");
      if (!(await inConversationOf(ctx))) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", NOT_THE_CONTACTS_CONVERSATION_NOTE);
      return rehearsed(
        `the message box is there, in a conversation with this contact${opened.sendMessageButton.visible ? ", and so is the Send button" : ", but the Send button is not shown yet"}. A real run would type ${text.length} characters and press Send. Nothing was typed and nothing was sent.`,
        { outcome: "DONE", code: "DELIVERED", text_hash: hash },
      );
    }

    // 3. Open the box.
    if (!leaseHolds(ctx)) return failed(ctx, "LEASE_LOST", "The time for this task ran out before the message was written. Nothing was typed or sent.");
    await clickNamed(ctx, "messageButton");
    const afterOpen = await detectBlocker(port, { allowOrigin: ctx.allowOrigin ?? null });
    if (afterOpen) return stoppedBy(ctx, afterOpen);
    const waited = await waitForBox(ctx, ["messageBox", "ownMessage"]);
    if (waited.blocker) return stoppedBy(ctx, waited.blocker);
    const opened = waited.seen;
    if (!opened.messageBox.visible) return needsPerson(ctx, "MESSAGE_BOX_NOT_FOUND");
    if (!(await inConversationOf(ctx))) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", NOT_THE_CONTACTS_CONVERSATION_NOTE);
    if (opened.messageBox.texts.some((t) => t.trim() !== "")) {
      return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", "A person is needed: the message box already holds text, so nothing was typed. Look at the browser window that stays open. Nothing was sent.");
    }
    const before = { count: opened.ownMessage.count, last: lastOf(opened.ownMessage.texts) };

    // 4. Type, and read the box back.
    if (!leaseHolds(ctx)) return failed(ctx, "LEASE_LOST", "The time for this task ran out before the message was written. Nothing was typed or sent.");
    await typeInConversation(ctx, "messageBox", text);
    typed = true;
    // LinkedIn enables the Send button a moment AFTER the text appears (the first real run, 2026-12-17, looked at once and found it not ready): look a fixed number of times, a fixed time apart (no random timing)
    let written = await port.read(["messageBox", "sendMessageButton"]);
    for (let look = 1; look < TIMING.sendPolls && !(written.sendMessageButton.visible && written.sendMessageButton.enabled); look += 1) {
      await ctx.sleep(TIMING.sendPollMs);
      written = await port.read(["messageBox", "sendMessageButton"]);
    }
    const inBox = lastOf(written.messageBox.texts);
    if (inBox === null || normalize(inBox) !== normalize(text)) {
      await clearBox(ctx);
      return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", "A person is needed: the message box does not hold exactly the approved text, so nothing was sent. Look at the browser window that stays open.");
    }
    if (!written.sendMessageButton.visible || !written.sendMessageButton.enabled) {
      await clearBox(ctx);
      return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", `A person is needed: the Send button is not available, so nothing was sent. Look at the browser window that stays open. (Send button: ${written.sendMessageButton.count} found, ${written.sendMessageButton.visible ? "visible" : "not visible"}, ${written.sendMessageButton.enabled ? "enabled" : "not enabled"}.)`);
    }

    // 5. The last look at the lease, then Send. From the next line on, the SEND RULE holds.
    if (!leaseHolds(ctx)) {
      await clearBox(ctx);
      return failed(ctx, "LEASE_LOST", "The time for this task ran out before Send. The text was removed from the box and nothing was sent.");
    }
    if (ctx.rehearse) throw new Error("a rehearsal never sends");
    await guardBeforeConversation(ctx, "sendMessageButton");
    await ctx.sentLog.add(task.task_id); // the record comes BEFORE the click: if it cannot be written, nothing is sent
    sendAttempted = true;
    await port.click("sendMessageButton");

    // 6. Confirm. Only the person's own messages are looked at, and the text is compared inside the program.
    for (let i = 0; i < TIMING.confirmPolls; i += 1) {
      await ctx.sleep(TIMING.confirmPollMs);
      let seen;
      try {
        seen = await port.read(["ownMessage"]);
      } catch {
        continue; // the page may be reloading right after Send: look again at the next poll; a message that is never seen ends as an unknown delivery below
      }
      if (appearedAsNew(seen.ownMessage, before, text)) return done(ctx, "DELIVERED", "The message was sent and appears in the conversation.", { text_hash: hash });
    }
    return needsPerson(ctx, "DELIVERY_UNKNOWN");
  } catch (error) {
    if (sendAttempted) return needsPerson(ctx, "DELIVERY_UNKNOWN");
    if (typed) await clearBox(ctx);
    const guard = guardOutcome(ctx, error);
    if (guard) return guard;
    return failed(ctx, failureCodeOf(error), "The step stopped because of an error in the browser before Send. Nothing was sent.");
  }
}
