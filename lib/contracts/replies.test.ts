import { describe, expect, it } from "vitest";
import {
  AUTOPILOT_REPLY_TURN_LIMIT,
  AiReplyClassification,
  AiReplyDraft,
  HAND_OVER_REASONS,
  HAND_OVER_WORDS,
  REPLY_ANSWERABLE_CLASSES,
  REPLY_AUDIT_ACTIONS,
  REPLY_CLASSES,
  REPLY_CLOSING_CLASSES,
  REPLY_RETENTION_DAYS,
  REPLY_STATES,
  REPLY_STOP_CLASSES,
  ReplyPatch,
  ReplyQuery,
  ReplyView,
  replyMoveAllowed,
} from "./replies";
import { ClaimedTask, CompanionResult, IncomingMessage, LINKEDIN_REPLY_MAX_MESSAGES, QueueTaskInput, doneCodeFitsKind, doneShapeFitsKind } from "./linkedin";
import { BOOKING_LINK_MAX_CHARS, normalizeBookingLink } from "./meetings";

describe("CR-018 F3: reading replies", () => {
  it("a conversation read carries a profile link and a message cap; the result carries texts only for NEW_MESSAGES", () => {
    const claimed = { task_id: "t1", lease_expires_at: "2026-12-16T10:00:00Z", kind: "CHECK_REPLY", profile_url: "https://www.linkedin.com/in/jane-doe-1", max_messages: LINKEDIN_REPLY_MAX_MESSAGES };
    expect(ClaimedTask.safeParse(claimed).success).toBe(true);
    expect(ClaimedTask.safeParse({ ...claimed, max_messages: 6 }).success).toBe(false);
    const msgs = [{ text: "Sounds interesting, tell me more." }];
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "NEW_MESSAGES", messages: msgs }).success).toBe(true);
    expect(CompanionResult.safeParse({ outcome: "DONE", code: "NEW_MESSAGES", messages: Array(6).fill(msgs[0]) }).success).toBe(false);
    expect(IncomingMessage.safeParse({ text: "x", name: "Jane" }).success).toBe(false); // text only
    expect(IncomingMessage.safeParse({ text: "   " }).success).toBe(false);
    expect(doneCodeFitsKind("CHECK_REPLY", "NO_THREAD")).toBe(true);
    expect(doneCodeFitsKind("CHECK_REPLY", "FOUND")).toBe(false);
    expect(doneShapeFitsKind("CHECK_REPLY", { code: "NEW_MESSAGES", messages: msgs })).toBe(true);
    expect(doneShapeFitsKind("CHECK_REPLY", { code: "NEW_MESSAGES" })).toBe(false);
    expect(doneShapeFitsKind("CHECK_REPLY", { code: "NO_NEW_MESSAGES", messages: msgs })).toBe(false);
    expect(doneShapeFitsKind("CHECK_REPLY", { code: "NO_THREAD" })).toBe(true);
  });
  it("a person may queue one read of one contact", () => {
    expect(QueueTaskInput.safeParse({ kind: "CHECK_REPLY", contact_id: "00000000-0000-4000-8000-000000000002" }).success).toBe(true);
    expect(QueueTaskInput.safeParse({ kind: "CHECK_REPLY" }).success).toBe(false);
  });
  it("the classes, the closing classes and the answerable classes are consistent", () => {
    expect(REPLY_CLASSES).toContain("UNSUBSCRIBE");
    for (const c of REPLY_ANSWERABLE_CLASSES) expect(REPLY_CLOSING_CLASSES).not.toContain(c);
    for (const c of REPLY_STOP_CLASSES) expect(REPLY_CLOSING_CLASSES).toContain(c);
    expect([...REPLY_ANSWERABLE_CLASSES]).toEqual(["INTERESTED", "QUESTION"]);
    expect(REPLY_RETENTION_DAYS).toBe(30);
    expect(AUTOPILOT_REPLY_TURN_LIMIT).toBe(4);
  });
  it("every hand-over reason has a plain sentence", () => {
    expect(Object.keys(HAND_OVER_WORDS).sort()).toEqual([...HAND_OVER_REASONS].sort());
    for (const r of HAND_OVER_REASONS) expect(HAND_OVER_WORDS[r].length).toBeGreaterThan(10);
  });
  it("the reply state machine only moves forward and CLOSED is final", () => {
    expect(replyMoveAllowed("NEW", "CLASSIFIED")).toBe(true);
    expect(replyMoveAllowed("CLASSIFIED", "ANSWERED")).toBe(true);
    expect(replyMoveAllowed("HANDED_OVER", "CLOSED")).toBe(true);
    expect(replyMoveAllowed("CLOSED", "NEW")).toBe(false);
    expect(replyMoveAllowed("ANSWERED", "CLASSIFIED")).toBe(false);
    expect(REPLY_STATES).toHaveLength(5);
  });
  it("the AI's two answers are strict: a class from the list, a bounded text, no extra key", () => {
    expect(AiReplyClassification.safeParse({ class: "INTERESTED", hand_over: [], confident: true }).success).toBe(true);
    expect(AiReplyClassification.safeParse({ class: "MAYBE", hand_over: [], confident: true }).success).toBe(false);
    expect(AiReplyClassification.safeParse({ class: "OTHER", hand_over: ["ARE_YOU_A_BOT"], confident: false, note: "x" }).success).toBe(false);
    expect(AiReplyDraft.safeParse({ text: "Thanks for replying. Here is my booking page.", uses_booking_link: true, answerable: true }).success).toBe(true);
    expect(AiReplyDraft.safeParse({ text: "x".repeat(601), uses_booking_link: true, answerable: true }).success).toBe(false);
  });
  it("the view carries the personal text only for the screen and its query is bounded; the patch has one action", () => {
    const view = { id: "r1", company: { id: "c1", name: "Acme" }, contact_id: "k1", contact_name: "Jane", received_at: "2026-12-16T10:00:00Z", text: "Hello", state: "HANDED_OVER", class: "OTHER", hand_over: ["UNCLEAR"], answer_draft_id: null, expires_at: "2027-01-15T10:00:00Z" };
    expect(ReplyView.safeParse(view).success).toBe(true);
    expect(ReplyView.safeParse({ ...view, text: null }).success).toBe(true);
    expect(ReplyQuery.parse({}).filter).toBe("needs_you");
    expect(ReplyQuery.safeParse({ limit: 51 }).success).toBe(false);
    expect(ReplyPatch.safeParse({ action: "HANDLED" }).success).toBe(true);
    expect(ReplyPatch.safeParse({ action: "CLOSED" }).success).toBe(false);
    expect(ReplyPatch.safeParse({ action: "HANDLED", text: "x" }).success).toBe(false);
  });
  it("audit names are their own list and never name a send", () => {
    expect(REPLY_AUDIT_ACTIONS.some((a) => /SEND|SENT|DELIVER|APPROV|AUTO\b/.test(a))).toBe(false);
  });
});

describe("CR-018 F4: the booking link", () => {
  it("accepts a normal https booking page and keeps its path and query", () => {
    expect(normalizeBookingLink(" https://cal.com/jane-doe/30min ")).toBe("https://cal.com/jane-doe/30min");
    expect(normalizeBookingLink("https://Calendly.com/jane?month=2027-01")).toBe("https://calendly.com/jane?month=2027-01");
    expect(normalizeBookingLink("https://cal.com:443/jane")).toBe("https://cal.com/jane");
  });
  it("refuses http, other schemes, a user name, a port, an IP address, localhost, a fragment, spaces and a link that is too long", () => {
    for (const bad of [
      "http://cal.com/jane",
      "javascript:alert(1)",
      "https://user:pw@cal.com/jane",
      "https://cal.com:8443/jane",
      "https://127.0.0.1/jane",
      "https://localhost/jane",
      "https://cal.com/jane#x",
      "https://cal.com/ja ne",
      "https://intranet/jane",
      "https://[::1]/jane",
      "",
      "cal.com/jane",
      `https://cal.com/${"a".repeat(BOOKING_LINK_MAX_CHARS)}`,
    ]) {
      expect(normalizeBookingLink(bad), bad).toBeNull();
    }
  });
});
