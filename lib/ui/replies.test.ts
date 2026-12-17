/**
 * The pure helpers of the Replies screen (CR-018 phases F3 and F4): who may see it, the words of every class, state and hand-over reason (the contract's own), the text that was removed after
 * 30 days, the one action and its note, the empty and summary lines, and how pages and one changed reply join the list. No React here. Owner: WS-FE.
 */
import { describe, expect, it } from "vitest";
import { HAND_OVER_REASONS, HAND_OVER_WORDS, REPLY_CLASSES, REPLY_RETENTION_DAYS, REPLY_STATES, type ReplyView } from "@/lib/contracts/replies";
import {
  appendReplies,
  canMarkHandled,
  canSeeReplies,
  handOverWords,
  HANDLED_LABEL,
  NO_LINKEDIN_WRITE_NOTE,
  REPLIES_HREF,
  REPLY_CLASS_LABEL,
  REPLY_CLASS_TONE,
  REPLY_FILTER_LABEL,
  REPLY_STATE_INFO,
  REPLY_TEXT_REMOVED,
  replaceReply,
  replyAnswerHref,
  replyClassLabel,
  replyCompanyHref,
  replyEmptyWords,
  replySummary,
} from "./replies";

const reply = (id: string, over: Partial<ReplyView> = {}): ReplyView => ({
  id,
  company: { id: "co_1", name: "Dunmore Cold Storage" },
  contact_id: "ct_1",
  contact_name: "Hugh Maddox",
  received_at: "2026-12-16T10:00:00.000Z",
  text: "Thanks.",
  state: "HANDED_OVER",
  class: "OTHER",
  hand_over: ["UNCLEAR"],
  answer_draft_id: null,
  expires_at: "2027-01-15T10:00:00.000Z",
  ...over,
});

describe("who sees the Replies page", () => {
  it("a Reviewer and an Admin do; a Researcher and a person with no roles do not", () => {
    expect(canSeeReplies(["reviewer"])).toBe(true);
    expect(canSeeReplies(["admin"])).toBe(true);
    expect(canSeeReplies(["researcher"])).toBe(false);
    expect(canSeeReplies([])).toBe(false);
    expect(canSeeReplies(null)).toBe(false);
  });
  it("the page is /replies and an answer opens in Approvals", () => {
    expect(REPLIES_HREF).toBe("/replies");
    expect(replyAnswerHref("abc-123")).toBe("/approvals/abc-123");
    expect(replyCompanyHref("co 1")).toBe("/companies/co%201");
  });
  it("the two switches are Needs you and All", () => {
    expect(REPLY_FILTER_LABEL).toEqual({ needs_you: "Needs you", all: "All" });
  });
});

describe("the words of a reply", () => {
  it("every class has its own plain label and a tone, and a reply not read yet says so", () => {
    for (const c of REPLY_CLASSES) {
      expect(REPLY_CLASS_LABEL[c], c).toMatch(/^[A-Z]/);
      expect(REPLY_CLASS_TONE[c], c).toBeTruthy();
    }
    expect(new Set(REPLY_CLASSES.map((c) => REPLY_CLASS_LABEL[c])).size).toBe(REPLY_CLASSES.length);
    expect(replyClassLabel(null)).toBe("Not read yet");
    expect(replyClassLabel("UNSUBSCRIBE")).toBe("Asked us to stop");
  });
  it("every state has a label and a sentence", () => {
    for (const s of REPLY_STATES) {
      expect(REPLY_STATE_INFO[s].label, s).toBeTruthy();
      expect(REPLY_STATE_INFO[s].text, s).toMatch(/\.$/);
    }
    expect(REPLY_STATE_INFO.HANDED_OVER.label).toBe("Waiting for you");
    // A read reply can wait for the answer step, the monthly draft limit or the writer: the words say only that Autopilot is working on it.
    expect(REPLY_STATE_INFO.CLASSIFIED.text).toBe("Autopilot is working on this reply.");
  });
  it("the hand-over reasons are the contract's own words, in the order given, and the screen adds none", () => {
    for (const r of HAND_OVER_REASONS) expect(handOverWords([r]), r).toEqual([HAND_OVER_WORDS[r]]);
    expect(handOverWords(["PRICE_OR_CONTRACT", "NOT_ENGLISH"])).toEqual([HAND_OVER_WORDS.PRICE_OR_CONTRACT, HAND_OVER_WORDS.NOT_ENGLISH]);
    expect(handOverWords([])).toEqual([]);
  });
  it("a removed text says it was removed after 30 days", () => {
    expect(REPLY_RETENTION_DAYS).toBe(30);
    expect(REPLY_TEXT_REMOVED).toBe("The text was removed after 30 days.");
  });
  it("no word has an em dash or an en dash", () => {
    const all = [
      ...Object.values(REPLY_CLASS_LABEL),
      ...Object.values(REPLY_STATE_INFO).flatMap((i) => [i.label, i.text]),
      REPLY_TEXT_REMOVED,
      HANDLED_LABEL,
      NO_LINKEDIN_WRITE_NOTE,
      replyEmptyWords("needs_you").body,
      replyEmptyWords("all").body,
    ].join(" ");
    expect(all).not.toMatch(/[–—]/);
  });
});

describe("the one action", () => {
  it("is offered only for a reply that waits for a person, and the product says it does not write to LinkedIn", () => {
    for (const s of REPLY_STATES) expect(canMarkHandled({ state: s }), s).toBe(s === "HANDED_OVER");
    expect(HANDLED_LABEL).toBe("I dealt with this on LinkedIn");
    expect(NO_LINKEDIN_WRITE_NOTE).toMatch(/does not write to LinkedIn/);
  });
});

describe("the list", () => {
  it("an empty list says what it means for each switch", () => {
    expect(replyEmptyWords("needs_you").title).toBe("Nothing needs you");
    expect(replyEmptyWords("all").title).toBe("No replies yet");
  });
  it("the summary line counts, and says when only part is shown", () => {
    expect(replySummary("needs_you", 1, 1)).toBe("1 reply waiting for you, newest first");
    expect(replySummary("needs_you", 7, 7)).toBe("7 replies waiting for you, newest first");
    expect(replySummary("all", 12, 12)).toBe("12 replies, newest first");
    expect(replySummary("all", 20, 45)).toBe("Showing 20 of 45 replies, newest first");
  });
  it("a new page is added without repeats and keeps the server's order", () => {
    const a = [reply("1"), reply("2")];
    const next = appendReplies(a, [reply("2"), reply("3")]);
    expect(next.map((r) => r.id)).toEqual(["1", "2", "3"]);
  });
  it("one changed reply is put back and the others stay as they are", () => {
    const a = [reply("1"), reply("2")];
    const next = replaceReply(a, reply("2", { state: "CLOSED" }));
    expect(next.map((r) => r.state)).toEqual(["HANDED_OVER", "CLOSED"]);
    expect(next[0]).toBe(a[0]);
  });
});
