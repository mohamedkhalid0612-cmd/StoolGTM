/**
 * Pure helpers of the Replies screen (CR-018 phases F3 and F4; contract and fixed words: lib/contracts/replies.ts, design: project-docs/cr018-kickoff.md). No React here, so every rule that
 * decides what the screen shows is tested without a browser. Owner: WS-FE.
 *
 * PRIVACY (binding). A reply's text and the contact's name are personal data. They are drawn on the Replies screen and nowhere else: nothing in this file builds a sentence for a bell item,
 * a log line, an error message, Home or the Autopilot numbers out of them, and no function here takes the text or the name as an input for a sentence. The screen draws them as plain text.
 *
 * The product never writes to LinkedIn for a person. The one action a person has is "I dealt with this on LinkedIn": it closes the reply here, after the person answered on LinkedIn
 * themselves (or decided not to).
 */
import { HAND_OVER_WORDS, REPLY_FILTERS, REPLY_RETENTION_DAYS, type ReplyClass, type ReplyState, type ReplyView } from "@/lib/contracts/replies";
import { can } from "./permissions";

export type ReplyFilter = (typeof REPLY_FILTERS)[number];

// ---------------------------------------------------------------------------------------------------------------------
// Where things are
// ---------------------------------------------------------------------------------------------------------------------

export const REPLIES_HREF = "/replies";
export const REPLIES_LINK_LABEL = "Replies";
/** Replies the page asks for at a time (the contract allows up to 50). */
export const REPLIES_PAGE_SIZE = 20;
/** The draft that answers a reply, in Approvals. */
export const replyAnswerHref = (draftId: string): string => `/approvals/${encodeURIComponent(draftId)}`;
export const replyCompanyHref = (companyId: string): string => `/companies/${encodeURIComponent(companyId)}`;

// ---------------------------------------------------------------------------------------------------------------------
// Who may see it (the server checks the role again and answers 403 to a Researcher)
// ---------------------------------------------------------------------------------------------------------------------

/** Replies name people and carry their words, so they are for a Reviewer or an Admin. */
export const canSeeReplies = (roles: readonly string[] | null | undefined): boolean => can(roles, "review");
export const REPLIES_RESEARCHER_TITLE = "Replies are for Reviewers and Admins";
export const REPLIES_RESEARCHER_NOTE = "A reply names a person and holds what they wrote, so it is not shown to a Researcher. Ask a Reviewer or an Admin.";

// ---------------------------------------------------------------------------------------------------------------------
// The two switches
// ---------------------------------------------------------------------------------------------------------------------

export const REPLY_FILTER_LABEL: Record<ReplyFilter, string> = { needs_you: "Needs you", all: "All" };
export const REPLY_FILTER_ORDER: readonly ReplyFilter[] = REPLY_FILTERS;
export const REPLY_FILTER_NAME = "Which replies to show";

// ---------------------------------------------------------------------------------------------------------------------
// Words of a reply
// ---------------------------------------------------------------------------------------------------------------------

export const REPLY_CLASS_LABEL: Record<ReplyClass, string> = {
  INTERESTED: "Interested",
  QUESTION: "Asked a question",
  NOT_NOW: "Not now",
  NOT_INTERESTED: "Not interested",
  UNSUBSCRIBE: "Asked us to stop",
  COMPLAINT: "Complained",
  MEETING_CONFIRMED: "Meeting confirmed",
  OTHER: "Other",
};

/** The class in words, or that it has not been read yet. */
export const replyClassLabel = (c: ReplyClass | null): string => (c === null ? "Not read yet" : REPLY_CLASS_LABEL[c]);

export type ReplyTone = "success" | "warning" | "danger" | "neutral" | "info";

/** How a class looks (never colour alone: the chip carries the words too). A stop and a complaint are the ones that need care. */
export const REPLY_CLASS_TONE: Record<ReplyClass, ReplyTone> = {
  INTERESTED: "success",
  QUESTION: "info",
  NOT_NOW: "neutral",
  NOT_INTERESTED: "neutral",
  UNSUBSCRIBE: "warning",
  COMPLAINT: "danger",
  MEETING_CONFIRMED: "success",
  OTHER: "neutral",
};

export interface ReplyStateInfo {
  label: string;
  tone: ReplyTone;
  /** One short sentence. */
  text: string;
}

export const REPLY_STATE_INFO: Record<ReplyState, ReplyStateInfo> = {
  NEW: { label: "New", tone: "neutral", text: "Autopilot has not read this one yet." },
  CLASSIFIED: { label: "Read", tone: "neutral", text: "Autopilot is working on this reply." },
  ANSWERED: { label: "Answered automatically", tone: "success", text: "Autopilot wrote an answer. Open it to see where it stands." },
  HANDED_OVER: { label: "Waiting for you", tone: "warning", text: "Autopilot did not answer this one. A person needs to look at it." },
  CLOSED: { label: "Closed", tone: "neutral", text: "Nothing more to do here." },
};

/** The reasons a reply was handed to a person, in the contract's words, in the server's order. */
export const handOverWords = (reasons: readonly (keyof typeof HAND_OVER_WORDS)[]): string[] => reasons.map((r) => HAND_OVER_WORDS[r]);

// ---------------------------------------------------------------------------------------------------------------------
// The text and its retention
// ---------------------------------------------------------------------------------------------------------------------

/** Said where the text would be, once the server has removed it (30 days after the conversation was last active). */
export const REPLY_TEXT_REMOVED = `The text was removed after ${REPLY_RETENTION_DAYS} days.`;
export const REPLY_TEXT_KEPT_NOTE = `A reply's text is kept for ${REPLY_RETENTION_DAYS} days after the conversation was last active. Then only the answer type and the times stay.`;
export const replyTextLabel = "What they wrote";

// ---------------------------------------------------------------------------------------------------------------------
// The one action
// ---------------------------------------------------------------------------------------------------------------------

export const HANDLED_LABEL = "I dealt with this on LinkedIn";
export const HANDLED_BUSY = "Closing…";
export const HANDLED_DONE = "Marked as dealt with. This reply is closed.";
export const NO_LINKEDIN_WRITE_NOTE = "This product does not write to LinkedIn for you. Answer the person on LinkedIn yourself, then press the button.";
export const HANDLED_FAILED = "That could not be saved. Nothing was changed.";
/** The server answers 404 "Not found" for a reply that is not in this organization (or was removed): the screen says it in plain words. */
export const HANDLED_GONE = "This reply could not be found. Reload the page to see the current list. Nothing was changed.";

/** Only a reply that waits for a person has the button. Every other state has no action. */
export const canMarkHandled = (r: Pick<ReplyView, "state">): boolean => r.state === "HANDED_OVER";

// ---------------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------------

export interface EmptyWords {
  title: string;
  body: string;
}

/** What an empty list says for each switch. */
export function replyEmptyWords(filter: ReplyFilter): EmptyWords {
  return filter === "needs_you"
    ? { title: "Nothing needs you", body: "No reply is waiting for a person. When someone replies and Autopilot hands it over, it shows here and in the bell." }
    : { title: "No replies yet", body: "When someone answers a message in LinkedIn, and Read replies is on in Autopilot, the reply shows here." };
}

/** "12 replies waiting for you", "Showing 10 of 12 replies". */
export function replySummary(filter: ReplyFilter, shown: number, total: number): string {
  const noun = total === 1 ? "reply" : "replies";
  if (shown < total) return `Showing ${shown} of ${total} ${noun}, newest first`;
  return filter === "needs_you" ? `${total} ${noun} waiting for you, newest first` : `${total} ${noun}, newest first`;
}

/** A page of replies added to what is on screen. A reply that is already shown is not shown twice, and the server's order (newest first) is kept. */
export function appendReplies(shown: readonly ReplyView[], next: readonly ReplyView[]): ReplyView[] {
  const seen = new Set(shown.map((r) => r.id));
  return [...shown, ...next.filter((r) => !seen.has(r.id))];
}

/** One changed reply put back into the list it came from; the rest is left as it is. */
export const replaceReply = (shown: readonly ReplyView[], changed: ReplyView): ReplyView[] => shown.map((r) => (r.id === changed.id ? changed : r));
