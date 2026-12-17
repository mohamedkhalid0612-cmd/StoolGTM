/**
 * CR-018 phase F3: tests of the pure schedule (lib/domain/reply-schedule.ts): when a conversation is read, and when a follow-up may be asked for. Times only: no text, no name.
 */
import { describe, expect, it } from "vitest";
import { REPLY_CHECK_EVERY_HOURS, REPLY_CHECK_FIRST_AFTER_HOURS, REPLY_CHECK_WINDOW_DAYS, REPLY_FOLLOW_UP_CLEAN_CHECK_HOURS } from "../contracts/replies";
import { REPLY_CHECK_RETRY_AFTER_HOURS, cleanReadForFollowUp, companyReadable, replyCheckDue, type ReplyCheckFacts } from "./reply-schedule";

const H = 3_600_000;
const DELIVERED = "2026-12-10T10:00:00.000Z";
const at = (hoursAfterDelivery: number): Date => new Date(Date.parse(DELIVERED) + hoursAfterDelivery * H);
const facts = (o: Partial<ReplyCheckFacts> = {}): ReplyCheckFacts => ({
  company_status: "RESEARCHED",
  company_country: "GB",
  delivered_at: DELIVERED,
  reply_checked_at: null,
  thread_closed_at: null,
  do_not_contact: false,
  last_reply_at: null,
  live_check: false,
  last_check_queued_at: null,
  ...o,
});

describe("the numbers are the contract's", () => {
  it("4 hours, then every 24, for 14 days; a clean read counts for 24 hours", () => {
    expect([REPLY_CHECK_FIRST_AFTER_HOURS, REPLY_CHECK_EVERY_HOURS, REPLY_CHECK_WINDOW_DAYS, REPLY_FOLLOW_UP_CLEAN_CHECK_HOURS]).toEqual([4, 24, 14, 24]);
    expect(REPLY_CHECK_RETRY_AFTER_HOURS).toBeGreaterThan(0);
  });
});

describe("replyCheckDue: the first read", () => {
  it("is due 4 hours after the delivery and not a minute before", () => {
    expect(replyCheckDue(facts(), new Date(at(4).getTime() - 60_000))).toBe(false);
    expect(replyCheckDue(facts(), at(4))).toBe(true);
    expect(replyCheckDue(facts(), at(30))).toBe(true);
  });

  it("a read that was made before the newest delivery does not count: the new message gets its own first read", () => {
    const f = facts({ reply_checked_at: "2026-12-10T09:00:00.000Z" });
    expect(replyCheckDue(f, at(3))).toBe(false);
    expect(replyCheckDue(f, at(4))).toBe(true);
  });

  it("a delivery in the future is never due", () => {
    expect(replyCheckDue(facts(), at(-1))).toBe(false);
    expect(replyCheckDue(facts({ delivered_at: "not a time" }), at(5))).toBe(false);
  });
});

describe("replyCheckDue: the next reads", () => {
  it("every 24 hours after the last finished read", () => {
    const f = facts({ reply_checked_at: at(5).toISOString() });
    expect(replyCheckDue(f, at(5 + 23))).toBe(false);
    expect(replyCheckDue(f, at(5 + 24))).toBe(true);
  });

  it("the window ends 14 days after the delivery", () => {
    const f = facts({ reply_checked_at: at(24 * 13).toISOString() });
    expect(replyCheckDue(f, at(24 * 14))).toBe(true);
    expect(replyCheckDue(f, new Date(at(24 * 14).getTime() + 1))).toBe(false);
    expect(replyCheckDue(facts(), at(24 * 15))).toBe(false);
  });

  it("a read that was queued less than an hour ago is not queued again (a failing read is not repeated at every pass)", () => {
    expect(replyCheckDue(facts({ last_check_queued_at: at(4).toISOString() }), new Date(at(4).getTime() + 30 * 60_000))).toBe(false);
    expect(replyCheckDue(facts({ last_check_queued_at: at(4).toISOString() }), at(5))).toBe(true);
  });

  it("not while a read is queued or claimed", () => {
    expect(replyCheckDue(facts({ live_check: true }), at(30))).toBe(false);
  });
});

describe("replyCheckDue: who is never read", () => {
  it("a contact who wrote after the message ends the window; a newer message of ours opens it again", () => {
    expect(replyCheckDue(facts({ last_reply_at: at(6).toISOString() }), at(30))).toBe(false);
    expect(replyCheckDue(facts({ last_reply_at: at(2).toISOString(), delivered_at: at(3).toISOString() }), at(8))).toBe(true); // our answer was delivered after their reply
  });

  it("a contact who asked to be left alone, and a closed thread", () => {
    expect(replyCheckDue(facts({ do_not_contact: true }), at(30))).toBe(false);
    expect(replyCheckDue(facts({ thread_closed_at: at(2).toISOString() }), at(30))).toBe(false);
  });

  it.each([
    ["suppressed", "SUPPRESSED", "GB"],
    ["an existing client", "BLOCKED_EXISTING_CLIENT", "GB"],
    ["a duplicate", "DUPLICATE", "GB"],
    ["on hold", "ON_HOLD", "GB"],
    ["in Germany", "RESEARCHED", "DE"],
    ["in Germany, lower case", "RESEARCHED", " de "],
    ["with no country", "RESEARCHED", ""],
    ["with a blank country", "RESEARCHED", "   "],
  ] as const)("a company that is %s", (_name, status, country) => {
    expect(companyReadable(status, country)).toBe(false);
    expect(replyCheckDue(facts({ company_status: status, company_country: country }), at(30))).toBe(false);
  });

  it("a researched company in the UK or the US is read", () => {
    expect(companyReadable("RESEARCHED", "GB")).toBe(true);
    expect(companyReadable("RESEARCHED", "US")).toBe(true);
  });
});

describe("cleanReadForFollowUp", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");
  const clean = { reply_checked_at: "2026-12-16T10:00:00.000Z", thread_closed_at: null, do_not_contact: false, has_reply: false };

  it("needs the switch, a read within 24 hours, no stored reply, an open thread and a contact who did not ask to stop", () => {
    expect(cleanReadForFollowUp(true, clean, now)).toBe(true);
    expect(cleanReadForFollowUp(false, clean, now)).toBe(false);
    expect(cleanReadForFollowUp(true, { ...clean, has_reply: true }, now)).toBe(false);
    expect(cleanReadForFollowUp(true, { ...clean, do_not_contact: true }, now)).toBe(false);
    expect(cleanReadForFollowUp(true, { ...clean, thread_closed_at: "2026-12-15T00:00:00.000Z" }, now)).toBe(false);
    expect(cleanReadForFollowUp(true, { ...clean, reply_checked_at: null }, now)).toBe(false);
  });

  it("the read must be at most 24 hours old", () => {
    expect(cleanReadForFollowUp(true, { ...clean, reply_checked_at: "2026-12-15T12:00:00.000Z" }, now)).toBe(true); // exactly 24 hours
    expect(cleanReadForFollowUp(true, { ...clean, reply_checked_at: "2026-12-15T11:59:59.000Z" }, now)).toBe(false);
    expect(cleanReadForFollowUp(true, { ...clean, reply_checked_at: "2026-12-16T13:00:00.000Z" }, now)).toBe(false); // a read in the future is not trusted
    expect(cleanReadForFollowUp(true, { ...clean, reply_checked_at: "garbage" }, now)).toBe(false);
  });
});
