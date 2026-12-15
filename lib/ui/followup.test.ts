import { describe, expect, it } from "vitest";
import { DRAFT_RULE_TEXT, type DraftHistoryItem, type DraftView } from "@/lib/contracts/draft";
import {
  FOLLOW_UP_ALREADY_SENT_MESSAGE,
  FOLLOW_UP_BLOCKED_MESSAGE,
  FOLLOW_UP_EXISTS_MESSAGE,
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  FOLLOW_UP_OUTCOME_MESSAGE,
  FOLLOW_UP_ROLE_MESSAGE,
} from "@/lib/contracts/followup";
import type { OutreachMessageView } from "@/lib/contracts/outreach";
import type { DraftState } from "@/lib/contracts/status";
import {
  applyWrittenFollowUp,
  chainOf,
  draftTitle,
  firstSentLine,
  followUpBlockModel,
  followUpCheckLines,
  followUpNotNeeded,
  followUpRequestCheck,
  followUpStateWords,
  FOLLOW_UP_REWRITE_STATES,
  FOLLOW_UP_WRITABLE_STATES,
  isFollowUp,
  newestVersionOf,
  sequenceOf,
  FOLLOW_UP_STATE_WORDS,
} from "./followup";
import { approveGate, actionGate, stateNote, warningNotes, whyOff } from "./approvals";

const ID1 = "00000000-0000-4000-8000-000000000001";
const ID2 = "00000000-0000-4000-8000-000000000002";

const item = (id: string, version: number, sequence: 1 | 2, state: DraftState = "DRAFT_READY"): DraftHistoryItem => ({ id, version, state, sequence, created_at: "2026-12-10T09:00:00.000Z" });

describe("which message is this", () => {
  it("treats an answer without a sequence as a first message", () => {
    expect(sequenceOf({})).toBe(1);
    expect(sequenceOf({ sequence: 1 })).toBe(1);
    expect(sequenceOf({ sequence: 2 })).toBe(2);
    expect(isFollowUp({})).toBe(false);
    expect(isFollowUp({ sequence: 2 })).toBe(true);
  });

  it("names a follow-up after the company and leaves a first message as it was", () => {
    expect(draftTitle({ company_name: "Northwind Logistics", sequence: 1 })).toBe("Northwind Logistics");
    expect(draftTitle({ company_name: "Northwind Logistics", sequence: 2 })).toBe("Follow-up to Northwind Logistics");
  });

  it("says when the first message was sent and how", () => {
    expect(firstSentLine({ sent_on: "2026-12-09", channel: "email" })).toBe("First message sent on 9 Dec 2026 by email");
    expect(firstSentLine({ sent_on: "2026-12-09", channel: "linkedin" })).toBe("First message sent on 9 Dec 2026 by LinkedIn");
  });

  it("splits a company's versions into the two chains, newest first, so each chain counts on its own", () => {
    const all = [item("a", 2, 1), item("b", 1, 1), item("c", 1, 2), item("d", 2, 2)];
    expect(chainOf(all, 1)?.map((v) => v.id)).toEqual(["a", "b"]);
    expect(chainOf(all, 2)?.map((v) => v.id)).toEqual(["d", "c"]);
    expect(newestVersionOf(all, 1)).toBe(2);
    expect(newestVersionOf(all, 2)).toBe(2);
    expect(newestVersionOf([item("a", 3, 1)], 2)).toBeNull();
    expect(chainOf(null, 1)).toBeNull();
    expect(newestVersionOf(null, 2)).toBeNull();
  });

  it("keeps an old answer (no sequence on any version) as one first-message chain", () => {
    const old = [{ id: "a", version: 2, state: "DRAFT_READY", created_at: "2026-12-10T09:00:00.000Z" }, { id: "b", version: 1, state: "EDITED", created_at: "2026-12-09T09:00:00.000Z" }] as DraftHistoryItem[];
    expect(chainOf(old, 1)).toHaveLength(2);
    expect(chainOf(old, 2)).toHaveLength(0);
    expect(newestVersionOf(old, 1)).toBe(2);
  });

  it("knows a reply, a meeting or a bounce makes the follow-up unneeded, and nothing else does", () => {
    expect(followUpNotNeeded(null)).toBe(false);
    expect(followUpNotNeeded(undefined)).toBe(false);
    expect(followUpNotNeeded({ outcome: null })).toBe(false);
    expect(followUpNotNeeded({ outcome: "NO_REPLY" })).toBe(false);
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) expect(followUpNotNeeded({ outcome })).toBe(true);
  });

  it("lists the seven checks of a follow-up, V7 last, in the contract's words", () => {
    const lines = followUpCheckLines();
    expect(lines.map((l) => l.rule)).toEqual(["V1", "V2", "V3", "V4", "V5", "V6", "V7"]);
    expect(lines[6].text).toBe(DRAFT_RULE_TEXT.V7);
  });

  it("has a plain word for every draft state", () => {
    for (const state of Object.keys(FOLLOW_UP_STATE_WORDS) as DraftState[]) expect(followUpStateWords(state).length).toBeGreaterThan(3);
    expect(followUpStateWords("DRAFT_READY")).toBe("waiting for approval");
  });
});

describe("who may ask for a follow-up, in the order the server checks", () => {
  const eligible = { roles: ["researcher"], outcome: null, companyStatus: "RESEARCHED", newestState: null } as const;

  it("accepts an eligible message for a researcher and for an admin, with no outcome or with No reply", () => {
    expect(followUpRequestCheck(eligible)).toEqual({ ok: true });
    expect(followUpRequestCheck({ ...eligible, roles: ["admin"], outcome: "NO_REPLY" })).toEqual({ ok: true });
  });

  it("refuses a person who holds only Reviewer, before anything else", () => {
    expect(followUpRequestCheck({ ...eligible, roles: ["reviewer"], outcome: "REPLIED", companyStatus: "ON_HOLD" })).toEqual({ ok: false, status: 403, message: FOLLOW_UP_ROLE_MESSAGE });
    expect(followUpRequestCheck({ ...eligible, roles: [] })).toMatchObject({ ok: false, status: 403 });
    expect(followUpRequestCheck({ ...eligible, roles: null })).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses a reply, a meeting and a bounce with the outcome sentence, before the company is looked at", () => {
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) expect(followUpRequestCheck({ ...eligible, outcome, companyStatus: "ON_HOLD" })).toEqual({ ok: false, status: 409, message: FOLLOW_UP_OUTCOME_MESSAGE });
  });

  it("refuses a company on hold, suppressed or an existing client", () => {
    for (const companyStatus of ["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT"]) expect(followUpRequestCheck({ ...eligible, companyStatus })).toEqual({ ok: false, status: 409, message: FOLLOW_UP_BLOCKED_MESSAGE });
  });

  it("refuses a second request while a follow-up is being written, waits, is approved or was copied, and says which", () => {
    for (const newestState of ["GENERATING", "VALIDATING", "REGENERATING", "EDITED", "APPROVED"] as const) expect(followUpRequestCheck({ ...eligible, newestState })).toEqual({ ok: false, status: 409, message: FOLLOW_UP_EXISTS_MESSAGE });
    for (const newestState of ["EXPORTED", "SENT"] as const) expect(followUpRequestCheck({ ...eligible, newestState })).toEqual({ ok: false, status: 409, message: FOLLOW_UP_ALREADY_SENT_MESSAGE });
  });

  it("lets a new version be written from the states that allow Write again", () => {
    for (const newestState of FOLLOW_UP_WRITABLE_STATES) expect(followUpRequestCheck({ ...eligible, newestState })).toEqual({ ok: true });
    expect([...FOLLOW_UP_WRITABLE_STATES].sort()).toEqual(["DRAFT_READY", "NEEDS_RESOLUTION", "REJECTED", "REVOKED", "VOIDED"]);
  });
});

const message = (over: Partial<OutreachMessageView> = {}): OutreachMessageView =>
  ({
    id: ID1,
    draft_id: ID2,
    company_id: ID1,
    company_name: "Harbour Cold Chain",
    domain: "harbour-coldchain.example",
    country: "GB",
    channel: "email",
    sent_on: "2026-12-09",
    sent_by_you: true,
    outcome: null,
    outcome_at: null,
    follow_up_on: null,
    follow_up_due: false,
    company_note: null,
    campaign: null,
    sequence: 1,
    can_update: true,
    created_at: "2026-12-09T09:00:00.000Z",
    follow_up_draft: { draft: null, can_request: true, reason: null },
    ...over,
  }) as OutreachMessageView;

describe("what a sent message draws about its follow-up", () => {
  it("draws nothing for an answer written before phase D", () => {
    expect(followUpBlockModel({ sequence: 1 })).toBeNull();
    expect(followUpBlockModel({})).toBeNull();
  });

  it("draws the tag and no button for a follow-up message", () => {
    expect(followUpBlockModel(message({ sequence: 2, follow_up_draft: undefined }))).toEqual({ tag: true, draft: null, action: null, note: null });
  });

  it("draws the button for an eligible message that has no follow-up yet", () => {
    expect(followUpBlockModel(message())).toEqual({ tag: false, draft: null, action: "write", note: null });
  });

  it("draws the server's reason as a quiet sentence and no button when the message is not eligible", () => {
    const m = message({ follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_OUTCOME_MESSAGE } });
    expect(followUpBlockModel(m)).toEqual({ tag: false, draft: null, action: null, note: FOLLOW_UP_OUTCOME_MESSAGE });
    const role = message({ follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE } });
    expect(followUpBlockModel(role)?.note).toBe(FOLLOW_UP_ROLE_MESSAGE);
  });

  it("falls back to a plain sentence when the server gave no reason", () => {
    expect(followUpBlockModel(message({ follow_up_draft: { draft: null, can_request: false, reason: null } }))?.note).toMatch(/cannot be written/);
  });

  it("draws the state in words and a link to the draft while it waits, with no button and no repeated sentence", () => {
    const m = message({ follow_up_draft: { draft: { id: ID2, state: "DRAFT_READY", version: 1 }, can_request: false, reason: FOLLOW_UP_EXISTS_MESSAGE } });
    expect(followUpBlockModel(m)).toEqual({ tag: false, draft: { id: ID2, href: `/approvals/${ID2}`, version: 1, state: "DRAFT_READY", words: "waiting for approval" }, action: null, note: null });
  });

  it("offers Write it again only for the states that cannot move on by themselves", () => {
    for (const state of FOLLOW_UP_REWRITE_STATES) {
      const m = message({ follow_up_draft: { draft: { id: ID2, state, version: 1 }, can_request: true, reason: null } });
      expect(followUpBlockModel(m)?.action).toBe("again");
    }
    const waiting = message({ follow_up_draft: { draft: { id: ID2, state: "DRAFT_READY", version: 1 }, can_request: true, reason: null } });
    expect(followUpBlockModel(waiting)?.action).toBeNull();
    const reviewerOnly = message({ follow_up_draft: { draft: { id: ID2, state: "NEEDS_RESOLUTION", version: 1 }, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE } });
    expect(followUpBlockModel(reviewerOnly)?.action).toBeNull();
    expect(followUpBlockModel(reviewerOnly)?.note).toBe(FOLLOW_UP_ROLE_MESSAGE);
  });

  it("keeps a reply or a hold as the reason beside a draft that exists", () => {
    const m = message({ follow_up_draft: { draft: { id: ID2, state: "DRAFT_READY", version: 1 }, can_request: false, reason: FOLLOW_UP_OUTCOME_MESSAGE } });
    expect(followUpBlockModel(m)?.note).toBe(FOLLOW_UP_OUTCOME_MESSAGE);
  });

  it("patches the message after a follow-up was written so the screen stays true", () => {
    const next = applyWrittenFollowUp(message(), { id: ID2, state: "DRAFT_READY", version: 1 });
    expect(next.follow_up_draft).toEqual({ draft: { id: ID2, state: "DRAFT_READY", version: 1 }, can_request: true, reason: null });
    const again = applyWrittenFollowUp(message(), { id: ID2, state: "APPROVED", version: 2 });
    expect(again.follow_up_draft).toEqual({ draft: { id: ID2, state: "APPROVED", version: 2 }, can_request: false, reason: FOLLOW_UP_EXISTS_MESSAGE });
    expect(applyWrittenFollowUp(message(), { id: ID2, state: "EXPORTED", version: 1 }).follow_up_draft?.reason).toBe(FOLLOW_UP_ALREADY_SENT_MESSAGE);
  });
});

describe("the approval view decisions for a follow-up that is no longer needed", () => {
  const view = (over: Partial<DraftView> = {}): Pick<DraftView, "can" | "state" | "version" | "warnings" | "consent_required" | "sequence"> => ({
    can: { approve: false, reject: true, edit: false, revoke: false, copy: false, export: false },
    state: "DRAFT_READY",
    version: 1,
    warnings: ["FOLLOW_UP_NOT_NEEDED"],
    consent_required: false,
    sequence: 2,
    ...over,
  });

  it("gives the contract's sentence for approve, edit, copy and export, and never for reject", () => {
    for (const action of ["approve", "edit", "copy", "export"] as const) expect(whyOff(action, view(), ["reviewer"], 1)).toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
  });

  it("keeps the role and the newer-version reasons ahead of it", () => {
    expect(whyOff("approve", view(), ["researcher"], 1)).not.toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
    expect(whyOff("approve", view({ version: 1 }), ["reviewer"], 2)).not.toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
  });

  it("turns Approve and Edit off with that sentence and leaves Reject on", () => {
    expect(approveGate(view() as never, ["reviewer"], false, 1)).toEqual({ allowed: false, reason: FOLLOW_UP_NOT_NEEDED_MESSAGE });
    expect(actionGate("edit", view() as never, ["reviewer"], 1)).toEqual({ allowed: false, reason: FOLLOW_UP_NOT_NEEDED_MESSAGE });
    expect(actionGate("reject", view() as never, ["reviewer"], 1)).toEqual({ allowed: true, reason: null });
  });

  it("shows the warning first, in the words of the contract, until the follow-up is rejected, voided or replaced", () => {
    const notes = warningNotes(["SELF_APPROVAL", "FOLLOW_UP_NOT_NEEDED"], "DRAFT_READY");
    expect(notes[0].warning).toBe("FOLLOW_UP_NOT_NEEDED");
    expect(notes[0].text).toBe(FOLLOW_UP_NOT_NEEDED_MESSAGE);
    for (const state of ["REJECTED", "VOIDED", "EDITED"] as const) expect(warningNotes(["FOLLOW_UP_NOT_NEEDED"], state)).toEqual([]);
  });

  it("points a follow-up that needs a person to the Outreach page, not to Write again on the company page", () => {
    const note = stateNote({ state: "NEEDS_RESOLUTION", sequence: 2 } as never, 1, 1);
    expect(note?.text).toMatch(/Outreach/);
    const first = stateNote({ state: "NEEDS_RESOLUTION", sequence: 1 } as never, 1, 1);
    expect(first?.text).not.toMatch(/Outreach page/);
  });
});
