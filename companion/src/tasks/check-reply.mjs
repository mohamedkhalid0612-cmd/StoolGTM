/**
 * CHECK_REPLY (CR-018 phase F3, owner decision A2): open the conversation with ONE contact the product already wrote to, and report the contact's own most recent messages.
 *
 * WHAT IT DOES, in this order:
 *   1. The claim must fit (max_messages 5). The profile link is checked like the link of every other kind. Nothing is opened otherwise.
 *   2. The contact's profile is opened and looked at (a blocker, a wrong page or a button that shows twice stops it: NEEDS_PERSON).
 *        Connect or Pending shown   -> DONE / NO_THREAD   (the person is not connected, so there is no conversation to open; nothing is clicked)
 *        none of the three          -> NEEDS_PERSON / PAGE_NOT_AS_EXPECTED
 *   3. The Message button opens the conversation (the same button and the same guards as the MESSAGE task: the browser must be on the contact's profile page and the button must match exactly once).
 *   4. It waits for the conversation (fixed looks, fixed waits, the same blockers on every look). Exactly ONE message box and ONE event list must be on the page, so that the messages are certainly
 *      the contact's: several open conversations, or none that is recognized, stop it (NEEDS_PERSON / PAGE_NOT_AS_EXPECTED, or MESSAGE_BOX_NOT_FOUND when no box opened).
 *   5. It reads the TEXT of the contact's own messages only (the selector `theirMessage`, the marker for "from them"; never a guess), the last five, oldest first, each cleaned and, when longer than 2000
 *      characters, reduced to its FIRST 1000 and its LAST 1000 characters (a closing "please stop" is as likely at the end of a long message as at its start, and the server reads both ends). The person's own messages are only COUNTED, never read as text, and the message box is never read at all (it may hold a half-written message of the person's own).
 *        messages read                  -> DONE / NEW_MESSAGES with them (the server decides what is new: it keeps hashes, so the latest five are always returned)
 *        the contact wrote nothing      -> DONE / NO_NEW_MESSAGES (the conversation has messages, all the person's own)
 *        the conversation is empty      -> DONE / NO_THREAD
 *        messages of the contact are there but none can be read as text (a picture, a voice note) -> NEEDS_PERSON / PAGE_NOT_AS_EXPECTED, never "no reply" (silence would let a follow-up go to someone who answered)
 *   6. It closes the conversation again (the close button, best effort) and changes nothing else.
 *
 * WHAT IT NEVER DOES (made true by construction): it runs on a port that can click only the Message button and the close button and can NEVER type (common.mjs `restrictPort`), and this file imports
 * no typing helper and names no Send button, no Connect button and no text box write. There is no typing and no Send click in this task, in a rehearsal or in a real run. Opening a conversation can mark
 * it as read on LinkedIn: that is a property of LinkedIn, not something the program does on purpose.
 *
 * A REHEARSAL does the same navigation (including opening and closing the conversation) and counting, reads no text at all (`countOnly`), stores nothing and reports REHEARSED with no payload.
 *
 * PRIVACY: the messages exist only in memory, from the read to the result. No sentence, no error and no log line built here holds one. The note of a step holds counts only.
 */
import { detectBlocker } from "../detect.mjs";
import { REPLY_MAX_MESSAGES, REPLY_TEXT_MAX_CHARS, claimShapeFits, cleanText } from "../protocol.mjs";
import { TIMING } from "../selectors.mjs";
import { AMBIGUOUS_NOTE, clickNamed, done, failed, failureCodeOf, guardOutcome, inConversationOf, needsPerson, openProfile, readProfileState, restrictPort, stoppedBy } from "./common.mjs";

const NOT_ONE_CONVERSATION_NOTE =
  "A person is needed: the page does not show exactly one conversation (none, or several are open), so the program cannot tell which messages are the contact's and it read nothing. Look at the browser window that stays open. Nothing was typed or sent.";
const UNREADABLE_NOTE =
  "A person is needed: the conversation holds messages of the contact that could not be read as text (a picture or a voice note, or the page looks different). The program does not report 'no reply' for them. Look at the conversation in the browser window that stays open.";

/** The elements this task may click, and nothing else: the Message button that opens the conversation, and the button that closes it again. */
const CLICKABLE = ["messageButton", "closeConversationButton"];

/** How many characters are kept from each end of a message that is longer than the limit. */
export const REPLY_END_CHARS = REPLY_TEXT_MAX_CHARS / 2;

/**
 * A message that fits the limit stays as it is. A longer one is reduced to its first `REPLY_END_CHARS` and its last `REPLY_END_CHARS` characters, joined with nothing between (the total never passes the
 * limit), so a stop word near the end is not lost. Neither end is cut inside an emoji or another pair of UTF-16 units. Pure.
 * @param {string} text   already cleaned
 * @returns {string}
 */
export function keepEnds(text) {
  if (text.length <= REPLY_TEXT_MAX_CHARS) return text;
  const chars = Array.from(text);
  let head = "";
  for (const ch of chars) {
    if (head.length + ch.length > REPLY_END_CHARS) break;
    head += ch;
  }
  let tail = "";
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    if (tail.length + chars[i].length > REPLY_END_CHARS) break;
    tail = chars[i] + tail;
  }
  return head + tail;
}

/**
 * The messages of a result: each text cleaned (the line breaks of a message stay) and, when longer than 2000 characters, reduced to its first 1000 and its last 1000 characters (`keepEnds`), empty ones
 * dropped, at most `max` (the latest), oldest first, each with exactly one field. Pure.
 * @param {unknown[]} texts   the texts read, oldest first
 * @param {number} [max]
 * @returns {{ text: string }[]}
 */
export function textsToMessages(texts, max = REPLY_MAX_MESSAGES) {
  const clean = (Array.isArray(texts) ? texts : []).map((t) => keepEnds(cleanText(t, Number.MAX_SAFE_INTEGER, { keepLines: true }))).filter((t) => t !== "");
  return clean.slice(-max).map((text) => ({ text }));
}

/** @param {import("./common.mjs").StepContext} ctx @returns {Promise<import("./common.mjs").StepOutcome>} */
export async function runCheckReply(ctx) {
  const allowOrigin = ctx.allowOrigin ?? null;
  try {
    if (!claimShapeFits(ctx.task)) return failed(ctx, "UNEXPECTED_ERROR", "The dashboard handed out a conversation check this program cannot read, so nothing was opened.");

    // This port can open, look, read, and click the two named buttons. It can never type.
    const port = restrictPort(ctx.port, CLICKABLE);
    const step = { ...ctx, port };
    const blockerOf = () => detectBlocker(port, { allowOrigin });

    // 2. The profile.
    let blocker = await openProfile(step);
    if (blocker) return stoppedBy(ctx, blocker);
    const state = await readProfileState(port);
    if (state.ambiguous) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", AMBIGUOUS_NOTE);
    if (state.connect || state.pending) return done(ctx, "NO_THREAD", "The contact is not connected, so there is no conversation to read. Nothing was clicked.");
    if (!state.message) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", "A person is needed: the profile shows none of Connect, Pending or Message. Look at the browser window that stays open. Nothing was done.");

    // 3. Open the conversation.
    await clickNamed(step, "messageButton");
    blocker = await blockerOf();
    if (blocker) return stoppedBy(ctx, blocker);

    // 4. Wait for it: fixed looks, fixed waits, the same blockers on every look. Numbers only (no text is read yet).
    let seen;
    for (let look = 1; ; look += 1) {
      seen = await port.read(["messageBox", "threadList", "ownMessage", "theirMessage"], { countOnly: true });
      const loaded = seen.messageBox.visible && seen.threadList.present && seen.ownMessage.count + seen.theirMessage.count > 0;
      if (loaded || look >= TIMING.threadPolls) break;
      await ctx.sleep(TIMING.threadPollMs);
      blocker = await blockerOf();
      if (blocker) return stoppedBy(ctx, blocker);
    }
    blocker = await blockerOf();
    if (blocker) return stoppedBy(ctx, blocker);
    if (!seen.messageBox.visible) return needsPerson(ctx, "MESSAGE_BOX_NOT_FOUND");
    if (seen.messageBox.count !== 1 || seen.threadList.count !== 1) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", NOT_ONE_CONVERSATION_NOTE);
    if (!(await inConversationOf(step))) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", NOT_ONE_CONVERSATION_NOTE);

    const theirs = seen.theirMessage.count;
    const own = seen.ownMessage.count;

    // 5 and 6. A rehearsal only counts. A real run reads the text of the contact's messages and nothing else.
    if (ctx.rehearse) {
      await closeConversation(step);
      return done(
        ctx,
        theirs > 0 ? "NEW_MESSAGES" : own > 0 ? "NO_NEW_MESSAGES" : "NO_THREAD",
        `the conversation opened and shows ${theirs} message${theirs === 1 ? "" : "s"} of the contact and ${own} of the person's own. A real run would read the contact's last ${Math.min(theirs, ctx.task.max_messages)}. Nothing was typed, read out or stored.`,
      );
    }
    if (theirs === 0) {
      await closeConversation(step);
      return own > 0
        ? done(ctx, "NO_NEW_MESSAGES", `The conversation shows ${own} message${own === 1 ? "" : "s"}, none of them from the contact.`)
        : done(ctx, "NO_THREAD", "The conversation is empty.");
    }
    const messages = textsToMessages((await port.read(["theirMessage"])).theirMessage.texts, ctx.task.max_messages);
    if (messages.length === 0) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", UNREADABLE_NOTE);
    await closeConversation(step);
    return done(ctx, "NEW_MESSAGES", `The conversation shows ${theirs} message${theirs === 1 ? "" : "s"} of the contact, and ${messages.length} were read.`, { messages });
  } catch (error) {
    const guard = guardOutcome(ctx, error);
    if (guard) return guard;
    return failed(ctx, failureCodeOf(error), "The conversation check stopped because of an error in the browser. Nothing was typed or sent.");
  }
}

/** Closes the conversation again. Best effort: when the button is not there exactly once, the browser window is closed after the task anyway. */
async function closeConversation(step) {
  try {
    await clickNamed(step, "closeConversationButton");
  } catch {
    /* nothing to do: the window is closed when the task ends */
  }
}
