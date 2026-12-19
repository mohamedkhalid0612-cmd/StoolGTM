/**
 * What the five step runners (connect, check-connection, message, find-contacts, check-reply) share: how a step ends, how a profile is opened, and how the profile's buttons are read.
 *
 * A step never throws: it ends with a StepOutcome. `found` is what the step really found or did, as a contract result body; `result` is what the program REPORTS. They are the same, except in a
 * rehearsal, where the program reports REHEARSED whatever it found (the server accepts nothing else from a rehearsal) and `found` tells the person what would have happened.
 *
 * @typedef {{ outcome: "DONE", code: string, text_hash?: string, candidates?: { name: string, headline: string, profile_url: string }[], messages?: { text: string }[] } | { outcome: "REHEARSED" } | { outcome: "NEEDS_PERSON", code: string } | { outcome: "FAILED", code: string }} ResultBody
 * @typedef {{ result: ResultBody, found: ResultBody, note: string, keepOpen: boolean, counts?: Record<string, number> }} StepOutcome   `counts`: how many elements matched each name the step looked for (numbers only)
 * @typedef {{ msLeft(): number }} Lease
 * @typedef {Object} StepContext
 * @property {import("../browser-port.mjs").BrowserPort} port
 * @property {{ task_id: string, kind: string, profile_url?: string, lease_expires_at: string, text?: string, text_hash?: string, company_name?: string, title_keywords?: string[], max_results?: number, max_messages?: number, profile_check?: { company_name: string, title_keywords: string[] } }} task
 *   `profile_url` is absent for FIND_CONTACTS (a search is about a company); `company_name`, `title_keywords` and `max_results` belong to FIND_CONTACTS only, `max_messages` to CHECK_REPLY only
 * @property {boolean} rehearse   a rehearsal opens pages and looks, and never clicks Connect or Send and never types
 * @property {string | null} [allowOrigin]   the local stand-in page of a test (never set in real use)
 * @property {Lease} lease        how much of the task's lease is left, in milliseconds (corrected for the clock of the server)
 * @property {(ms: number) => Promise<void>} sleep
 * @property {{ has(taskId: string): Promise<boolean>, add(taskId: string): Promise<void> }} [sentLog]   the local record of the messages that were sent (see settings.mjs): a MESSAGE needs it
 */
import { detectBlocker } from "../detect.mjs";
import { PERSON_NEEDED_TEXT } from "../messages.mjs";
import { profileRoleRank } from "../profile-fit.mjs";
import { isAllowedOrigin, isProfilePage, profilePathOf, resolveTarget } from "../linkedin-urls.mjs";

/** Stop before an action that cannot be undone when less than this much of the lease is left (milliseconds). */
export const LEASE_MARGIN_MS = 20_000;

/** The outcome of a step that ends with a result. In a rehearsal the reported result is REHEARSED. @returns {StepOutcome} */
function outcomeOf(ctx, found, note, keepOpen) {
  if (ctx.rehearse) return { result: { outcome: "REHEARSED" }, found, note: `Rehearsal: ${note}`, keepOpen };
  return { result: found, found, note, keepOpen };
}

export const done = (ctx, code, note, extra = {}) => outcomeOf(ctx, { outcome: "DONE", code, ...extra }, note, false);

/** The step stops because a person is needed. The browser window stays open so the person can act in it. */
export const needsPerson = (ctx, code, note) => outcomeOf(ctx, { outcome: "NEEDS_PERSON", code }, note ?? PERSON_NEEDED_TEXT[code], true);

/** Certainly nothing happened on LinkedIn (for a message: the step stopped before Send). */
export const failed = (ctx, code, note) => outcomeOf(ctx, { outcome: "FAILED", code }, note, false);

/** A rehearsal that found nothing to stop at. @returns {StepOutcome} */
export const rehearsed = (note, found) => ({ result: { outcome: "REHEARSED" }, found, note: `Rehearsal: ${note}`, keepOpen: false });

/** The step ends because a blocker (login, challenge, restriction, limit, wrong page) was recognized. */
export const stoppedBy = (ctx, blocker) => needsPerson(ctx, blocker.code, `${PERSON_NEEDED_TEXT[blocker.code]} (${blocker.reason})`);

/** The failure code for an exception: a timeout, or anything else. The message of the error is never used (it holds addresses). */
export function failureCodeOf(error) {
  const name = typeof error === "object" && error !== null ? error.name : undefined;
  const code = typeof error === "object" && error !== null ? error.code : undefined;
  return name === "TimeoutError" || code === "TIMEOUT" ? "TIMEOUT" : "UNEXPECTED_ERROR";
}

/** True when the lease has enough time left for one more step that cannot be undone. */
export const leaseHolds = (ctx) => ctx.lease.msLeft() >= LEASE_MARGIN_MS;

/**
 * The browser is not where the program expects it, or an element it must act on is not exactly one. Thrown by the guards below; every step runner turns it into
 * NEEDS_PERSON / PAGE_NOT_AS_EXPECTED (the step stops and does nothing more). Its note is a fixed sentence.
 */
export class PageGuardError extends Error {
  /** @param {string} note */
  constructor(note) {
    super("the page is not as expected");
    this.name = "PageGuardError";
    this.note = note;
  }
}

/** The outcome for an error of a step: a guard that refused (a person is needed), or null for any other error (the caller decides). @returns {StepOutcome | null} */
export const guardOutcome = (ctx, error) => (error instanceof PageGuardError ? needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", error.note) : null);

const NOT_ON_PROFILE_NOTE =
  "A person is needed: the browser is not on the contact's profile page (the page changed, or LinkedIn sent it somewhere else), so the program stopped before it clicked or typed. Look at the browser window that stays open. Nothing more was done.";
const NOT_ONE_NOTE =
  "A person is needed: the page shows the button or box the program needs more than once (or not at all), so it cannot tell which one belongs to the contact and it stopped before it clicked or typed. Look at the browser window that stays open. Nothing more was done.";

/** True when the browser is on exactly the profile page of the task (the origin that was opened and /in/<slug>, with at most one trailing slash). */
export async function onProfilePage(ctx) {
  return isProfilePage(await ctx.port.location(), ctx.task.profile_url, ctx.allowOrigin ?? null);
}

/**
 * The guard before EVERY click and before typing: the browser is still on the task's profile page, and the named element matches exactly once. Throws a PageGuardError when not.
 * @param {StepContext} ctx @param {string} name
 */
export async function guardBefore(ctx, name) {
  if (!(await onProfilePage(ctx))) throw new PageGuardError(NOT_ON_PROFILE_NOTE);
  const seen = await ctx.port.read([name]);
  if (seen[name].count !== 1) throw new PageGuardError(NOT_ONE_NOTE);
}

/** Guards, then clicks. @param {StepContext} ctx @param {string} name */
export async function clickNamed(ctx, name) {
  await guardBefore(ctx, name);
  await ctx.port.click(name);
}

/** Guards, then types (an empty text clears the box). @param {StepContext} ctx @param {string} name @param {string} text */
export async function typeNamed(ctx, name, text) {
  await guardBefore(ctx, name);
  await ctx.port.type(name, text);
}

const NOT_IN_CONVERSATION_NOTE =
  "A person is needed: the browser is not in a conversation with this contact (the page changed, LinkedIn sent it somewhere else, or the conversation is with somebody else), so the program stopped before it clicked or typed. Look at the browser window that stays open. Nothing more was done.";

/** The slug of the task's profile link (a plain `/in/<slug>` link), or null. */
const slugOfTask = (ctx) => profilePathOf(ctx.task.profile_url)?.slice("/in/".length) ?? null;

/**
 * True when the browser is in the conversation of THIS contact. Two shapes count, and nothing else:
 *   - the contact's own profile page (a conversation box that opens as a pop-up on the profile, the shape the stand-in page and older LinkedIn pages have), or
 *   - a messaging page of the allowed host (path /messaging/...) whose one-to-one card links to the contact's profile (`threadPerson` for the slug of the task). That is the real LinkedIn: the Message
 *     button opens a full messaging page, and the card at the top of the conversation says who it is with. A conversation with anybody else, or a page with no such card, is NOT accepted.
 * @param {StepContext} ctx
 */
export async function inConversationOf(ctx) {
  const where = await ctx.port.location();
  // The profile page counts only for the local stand-in page of a test. On the real LinkedIn a profile page can hold a docked pop-up conversation with ANOTHER person (also a `.msg-form`), and the
  // Message button leads to a messaging page anyway, so a box that shows while the browser is still on the profile is never trusted there (independent review, 2026-12-16).
  if (ctx.allowOrigin && isProfilePage(where, ctx.task.profile_url, ctx.allowOrigin)) return true;
  if (typeof where?.origin !== "string" || typeof where?.path !== "string") return false;
  if (!isAllowedOrigin(where.origin, ctx.allowOrigin ?? null) || !where.path.startsWith("/messaging/")) return false;
  const slug = slugOfTask(ctx);
  if (slug === null) return false;
  const seen = await ctx.port.read(["threadPerson"], { slug });
  return seen.threadPerson.count >= 1;
}

/**
 * The guard before typing into the message box and before pressing Send (and before the clean-up of the box): the browser is in the conversation of the task's contact (`inConversationOf`), and the named
 * element matches exactly once. Throws a PageGuardError when not.
 * @param {StepContext} ctx @param {string} name
 */
export async function guardBeforeConversation(ctx, name) {
  if (!(await inConversationOf(ctx))) throw new PageGuardError(NOT_IN_CONVERSATION_NOTE);
  const seen = await ctx.port.read([name]);
  if (seen[name].count !== 1) throw new PageGuardError(NOT_ONE_NOTE);
}

/** Guards (in the conversation of the contact), then types (an empty text clears the box). @param {StepContext} ctx @param {string} name @param {string} text */
export async function typeInConversation(ctx, name, text) {
  await guardBeforeConversation(ctx, name);
  await ctx.port.type(name, text);
}

/**
 * Opens the task's profile and looks for a blocker. Nothing is opened when the link does not match the contract's profile-link rule. After the page is open the browser must be on
 * exactly the task's profile page: a link that LinkedIn sends somewhere else (the feed, a search page, another person) is a page that is not as expected.
 * @returns {Promise<null | { code: string, reason: string }>}  null when the profile is open and nothing stops the program
 */
export async function openProfile(ctx) {
  const target = resolveTarget(ctx.task.profile_url, ctx.allowOrigin ?? null);
  if (target === null) return { code: "CONTACT_NOT_FOUND", reason: "the profile link is not one the program may open" };
  await ctx.port.open(target);
  const blocker = await detectBlocker(ctx.port, { allowOrigin: ctx.allowOrigin ?? null });
  if (blocker) return blocker;
  if (!(await onProfilePage(ctx))) return { code: "PAGE_NOT_AS_EXPECTED", reason: "the browser is not on the contact's profile page" };
  return null;
}

/**
 * The state of the contact as the profile shows it: which of Connect, Pending and Message are visible, and how many elements matched each. `ambiguous` is true when any of them matched more than
 * once (the program cannot tell which one is the contact's, and stops). Nothing else of the page is read.
 */
export async function readProfileState(port) {
  const seen = await port.read(["connectButton", "pendingButton", "messageButton", "firstDegree"]);
  return {
    connect: seen.connectButton.visible,
    pending: seen.pendingButton.visible,
    message: seen.messageButton.visible,
    connected: seen.firstDegree.visible,
    ambiguous: seen.connectButton.count > 1 || seen.pendingButton.count > 1 || seen.messageButton.count > 1,
  };
}

/** Preflight for Autopilot outreach. Profile text stays in memory and is never reported. */
export async function verifyOutreachProfile(ctx) {
  const check = ctx.task.profile_check;
  if (!check) return null;
  const { profileHeadline } = await ctx.port.read(["profileHeadline"]);
  if (profileHeadline.visible && profileRoleRank(profileHeadline.texts.join(" | "), check.company_name, check.title_keywords) >= 0) return null;
  return failed(ctx, "CONTACT_NOT_QUALIFIED", "The profile did not confirm a current decision-making role at the target company.");
}

/** The sentence for a profile whose buttons match more than once. */
export const AMBIGUOUS_NOTE =
  "A person is needed: the profile shows Connect, Pending or Message more than once, so the program cannot tell which one belongs to the contact. Look at the browser window that stays open. Nothing was done.";

/** Wraps a port so that the number of matches of every element that is looked at is kept (for the rehearsal report). Nothing else changes. */
export function observePort(port, counts) {
  return {
    open: (url) => port.open(url),
    location: () => port.location(),
    read: async (names, options) => {
      const seen = await port.read(names, options);
      for (const name of names) if (seen[name]) counts[name] = seen[name].count;
      return seen;
    },
    readCards: (limit) => port.readCards(limit),
    click: (name) => port.click(name),
    type: (name, text) => port.type(name, text),
    close: () => port.close(),
  };
}

/**
 * A port that can do LESS than the one it wraps: it may open pages, look and read, close, and click only the elements named in `clicks`; it can NEVER type. The two reading tasks of CR-018 run on
 * such a port, so "this task never types and never presses Send" is true by construction and not only by care: a click on any other element, and every attempt to type, throws at once.
 * @param {import("../browser-port.mjs").BrowserPort} port
 * @param {readonly string[]} clicks   the names of the elements the task may click (none for FIND_CONTACTS)
 * @returns {import("../browser-port.mjs").BrowserPort}
 */
export function restrictPort(port, clicks = []) {
  return {
    open: (url) => port.open(url),
    location: () => port.location(),
    read: (names, options) => port.read(names, options),
    readCards: (limit) => port.readCards(limit),
    click: async (name) => {
      if (!clicks.includes(name)) throw new Error("this step may not click that element");
      return port.click(name);
    },
    type: async () => {
      throw new Error("this step may not type");
    },
    close: () => port.close(),
  };
}
