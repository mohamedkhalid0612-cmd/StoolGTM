import { describe, expect, it } from "vitest";
import type { CompanyStatus, Role } from "@/lib/contracts";
import type { DraftCompanyInfo } from "./draft-facts";
import {
  NOT_LEAD_STATUSES,
  clearsFollowUp,
  companyNoteOf,
  compareNewestFirst,
  countersOf,
  countsOf,
  draftOutreachOf,
  followUpProblem,
  isFollowUpDue,
  leadsTotalOf,
  matchesFilter,
  sentOnProblem,
  sentRefusal,
  toOutreachView,
  type OutreachRow,
} from "./outreach";

const TODAY = "2026-12-15";
const company = (status: CompanyStatus = "RESEARCHED"): DraftCompanyInfo => ({ id: "c1", name: "Marigold Dental", domain: "marigold.example", country: "GB", status });
const row = (over: Partial<OutreachRow> = {}): OutreachRow => ({
  id: "m1",
  draft_id: "d1",
  company_id: "c1",
  channel: "email",
  sent_on: "2026-12-14",
  sent_by: "u1",
  outcome: null,
  outcome_at: null,
  outcome_by: null,
  follow_up_on: null,
  campaign_id: null,
  created_at: "2026-12-14T09:00:00.000Z",
  ...over,
});

describe("dates", () => {
  it("a sent date is from 365 days ago to today; the future and anything older are refused", () => {
    for (const d of [TODAY, "2026-12-14", "2025-12-15"]) expect(sentOnProblem(d, TODAY), d).toBeNull();
    for (const d of ["2026-12-16", "2025-12-14", "2030-01-01"]) expect(sentOnProblem(d, TODAY), d).not.toBeNull();
  });

  it("365 days back is counted by the calendar (a leap day moves the limit)", () => {
    expect(sentOnProblem("2023-03-01", "2024-02-29")).toBeNull(); // 365 days before 29 Feb 2024 is 1 Mar 2023
    expect(sentOnProblem("2023-02-28", "2024-02-29")).not.toBeNull();
  });

  it("a follow-up date is from today to 365 days ahead, and never before the day it was sent", () => {
    for (const d of [TODAY, "2026-12-18", "2027-12-15"]) expect(followUpProblem(d, TODAY, "2026-12-10"), d).toBeNull();
    for (const d of ["2026-12-14", "2027-12-16"]) expect(followUpProblem(d, TODAY, "2026-12-10"), d).not.toBeNull();
    expect(followUpProblem(TODAY, TODAY, "2026-12-16")).not.toBeNull(); // before the (impossible) sent date: still refused
  });

  it("a follow-up is due on its day and after, and only while there is no outcome", () => {
    expect(isFollowUpDue({ outcome: null, follow_up_on: TODAY }, TODAY)).toBe(true);
    expect(isFollowUpDue({ outcome: null, follow_up_on: "2026-12-01" }, TODAY)).toBe(true);
    expect(isFollowUpDue({ outcome: null, follow_up_on: "2026-12-16" }, TODAY)).toBe(false);
    expect(isFollowUpDue({ outcome: null, follow_up_on: null }, TODAY)).toBe(false);
    expect(isFollowUpDue({ outcome: "NO_REPLY", follow_up_on: TODAY }, TODAY)).toBe(false);
  });

  it("a reply, a meeting and a bounce clear the follow-up date; no reply and none yet do not", () => {
    expect([null, "NO_REPLY", "REPLIED", "MEETING", "BOUNCED"].map((o) => clearsFollowUp(o as OutreachRow["outcome"]))).toEqual([false, false, true, true, true]);
  });
});

describe("the company standing", () => {
  it("refuses to mark as sent for a hold, a suppression, a client record and a duplicate, each with its own plain sentence", () => {
    const refusals = (["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"] as CompanyStatus[]).map((s) => sentRefusal(s));
    for (const r of refusals) expect(r).toMatch(/cannot be marked as sent/);
    expect(new Set(refusals).size).toBe(4);
    for (const s of ["IMPORTED", "QUEUED", "RESEARCHING", "RESEARCHED", "NO_EVIDENCE", "NEEDS_RESOLUTION", "FAILED"] as CompanyStatus[]) expect(sentRefusal(s), s).toBeNull();
  });

  it("shows a note beside a sent message for a hold, a suppression or a client record only", () => {
    expect(companyNoteOf("ON_HOLD")).toBe("ON_HOLD");
    expect(companyNoteOf("SUPPRESSED")).toBe("SUPPRESSED");
    expect(companyNoteOf("BLOCKED_EXISTING_CLIENT")).toBe("BLOCKED_EXISTING_CLIENT");
    expect(companyNoteOf("DUPLICATE")).toBeNull();
    expect(companyNoteOf("RESEARCHED")).toBeNull();
  });
});

describe("lists and numbers", () => {
  const rows = [
    row({ id: "a", company_id: "c1", sent_on: "2026-12-10", outcome: "REPLIED" }),
    row({ id: "b", company_id: "c2", sent_on: "2026-12-14", outcome: "MEETING" }),
    row({ id: "c", company_id: "c3", sent_on: "2026-12-12", follow_up_on: TODAY }),
    row({ id: "d", company_id: "c3", sent_on: "2026-12-12", follow_up_on: "2026-12-20", created_at: "2026-12-12T10:00:00.000Z" }),
    row({ id: "e", company_id: "c4", sent_on: "2026-12-01", outcome: "NO_REPLY", follow_up_on: "2026-12-02" }),
  ];

  it("filters: all, no outcome yet, due", () => {
    expect(rows.filter((r) => matchesFilter(r, "all", TODAY)).map((r) => r.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(rows.filter((r) => matchesFilter(r, "no_outcome", TODAY)).map((r) => r.id)).toEqual(["c", "d"]);
    expect(rows.filter((r) => matchesFilter(r, "due", TODAY)).map((r) => r.id)).toEqual(["c"]);
    expect(countsOf(rows, TODAY)).toEqual({ all: 5, no_outcome: 2, due: 1 });
  });

  it("sorts newest sent date first, then the newest record, then the id", () => {
    expect([...rows].sort(compareNewestFirst).map((r) => r.id)).toEqual(["b", "c", "d", "a", "e"]); // c and d share a sent date: c was recorded later
  });

  it("counts a company once; a meeting is a reply; only waiting messages are due", () => {
    expect(countersOf(rows, TODAY)).toEqual({ contacted: 4, replied: 2, meetings: 1, follow_ups_due: 1 });
    expect(countersOf([], TODAY)).toEqual({ contacted: 0, replied: 0, meetings: 0, follow_ups_due: 0 });
  });

  it("leads are the companies that are not suppressed, not existing clients and not duplicates; a company on hold is still a lead", () => {
    expect([...NOT_LEAD_STATUSES].sort()).toEqual(["BLOCKED_EXISTING_CLIENT", "DUPLICATE", "SUPPRESSED"]);
    expect(leadsTotalOf({ RESEARCHED: 3, ON_HOLD: 2, IMPORTED: 1, SUPPRESSED: 4, BLOCKED_EXISTING_CLIENT: 1, DUPLICATE: 2 })).toBe(6);
    expect(leadsTotalOf({})).toBe(0);
  });
});

describe("views", () => {
  const ctx = (roles: Role[], userId = "u1") => ({ roles, userId, today: TODAY });

  it("a sent message view says 'you' without a user id, normalizes the times and computes due and the note", () => {
    const v = toOutreachView(row({ follow_up_on: TODAY, created_at: "2026-12-14T09:00:00.123456+00:00", outcome: null }), company("ON_HOLD"), ctx(["reviewer"]));
    expect(v).toMatchObject({ sent_by_you: true, follow_up_due: true, company_note: "ON_HOLD", can_update: true, created_at: "2026-12-14T09:00:00.123Z", outcome_at: null });
    expect(JSON.stringify(v)).not.toContain("u1");
    expect(toOutreachView(row(), company(), ctx(["reviewer"], "someone-else")).sent_by_you).toBe(false);
    expect(toOutreachView(row({ sent_by: null }), company(), ctx(["reviewer"])).sent_by_you).toBe(false);
    expect(toOutreachView(row(), company(), ctx(["researcher"])).can_update).toBe(false);
    expect(toOutreachView(row(), company(), ctx(["admin"])).can_update).toBe(true);
  });

  it("the approval view: markable only for a Reviewer or Admin, an EXPORTED draft with no message and a company in good standing", () => {
    const base = { row: { state: "EXPORTED" }, company: company(), sent: null, userId: "u1", today: TODAY };
    expect(draftOutreachOf({ ...base, roles: ["reviewer"] })).toEqual({ can_mark_sent: true, blocked_reason: null, sent: null });
    expect(draftOutreachOf({ ...base, roles: ["admin"] }).can_mark_sent).toBe(true);
    expect(draftOutreachOf({ ...base, roles: ["researcher"] })).toEqual({ can_mark_sent: false, blocked_reason: null, sent: null });
    for (const state of ["DRAFT_READY", "APPROVED", "REJECTED", "VOIDED", "NEEDS_RESOLUTION"]) expect(draftOutreachOf({ ...base, row: { state }, roles: ["reviewer"] }), state).toEqual({ can_mark_sent: false, blocked_reason: null, sent: null });
  });

  it("the approval view gives the reason for a hold, a suppression or a client record, and shows the message once it is marked", () => {
    const held = draftOutreachOf({ row: { state: "EXPORTED" }, company: company("ON_HOLD"), sent: null, roles: ["reviewer"], userId: "u1", today: TODAY });
    expect(held.can_mark_sent).toBe(false);
    expect(held.blocked_reason).toMatch(/on hold/);
    const marked = draftOutreachOf({ row: { state: "EXPORTED" }, company: company("SUPPRESSED"), sent: row(), roles: ["reviewer"], userId: "u1", today: TODAY });
    expect(marked.can_mark_sent).toBe(false);
    expect(marked.blocked_reason).toBeNull(); // already marked: nothing to explain
    expect(marked.sent).toMatchObject({ id: "m1", company_note: "SUPPRESSED", sent_by_you: true });
  });
});
