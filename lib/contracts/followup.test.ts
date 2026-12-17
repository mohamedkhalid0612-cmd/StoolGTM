import { describe, expect, it } from "vitest";
import {
  DRAFT_RULES_FIRST_MESSAGE,
  DRAFT_RULES_FOLLOW_UP,
  DRAFT_RULE_TEXT,
  DraftHistoryItem,
  DraftJobInput,
  DraftQueueItem,
  DraftRule,
  DraftSequence,
  DraftView,
  DraftWarning,
  FOLLOWUP_PROMPT_VERSION,
  FOLLOW_UP_ALREADY_SENT_MESSAGE,
  FOLLOW_UP_AUDIT_ACTIONS,
  FOLLOW_UP_BLOCKED_MESSAGE,
  FOLLOW_UP_EXISTS_MESSAGE,
  FOLLOW_UP_FACTS_MESSAGE,
  FOLLOW_UP_NOTE,
  FOLLOW_UP_NOT_NEEDED_MESSAGE,
  FOLLOW_UP_OUTCOME_MESSAGE,
  FOLLOW_UP_ROLE_MESSAGE,
  FollowUpContext,
  FollowUpDraftInput,
  FollowUpDraftState,
  FollowUpJobInput,
  FollowUpOf,
  OutreachMessageView,
} from "./index";

const ID = "0f0f0f0f-0000-4000-8000-000000000001";
const ID2 = "0f0f0f0f-0000-4000-8000-000000000002";
const at = "2026-12-15T10:00:00.000Z";

const fact = (id: string) => ({
  id,
  claim: "Opened a warehouse in Leeds",
  label: "VERIFIED_SOURCE",
  snippet: "our new Leeds warehouse opens in October",
  source_url: "https://northwind.example/news/leeds",
  retrieved_at: at,
});
const base = (facts: unknown[]) => ({
  company: { id: "c_1", name: "Northwind", domain: "northwind.example", country: "GB" },
  icp_version: 3,
  facts,
  offers: [{ kind: "REGULAR", name: "Starter", headline: "A clear start", description: "What we do.", cta: "Book a call" }],
});
const followUp = { first_message: { subject: "Leeds", segments: [{ type: "statement", text: "I saw your new Leeds warehouse." }] }, channel: "email", sent_days_ago: 6, outcome: "NO_REPLY" };

describe("the request (decision 11)", () => {
  it("takes one outreach id and nothing else", () => {
    expect(FollowUpDraftInput.safeParse({ outreach_id: ID }).success).toBe(true);
    expect(FollowUpDraftInput.safeParse({ outreach_id: "x" }).success).toBe(false);
    expect(FollowUpDraftInput.safeParse({}).success).toBe(false);
    expect(FollowUpDraftInput.safeParse({ outreach_id: ID, company_id: ID2 }).success).toBe(false); // strict: the company is never chosen by the client
    expect(FollowUpDraftInput.safeParse({ outreach_id: ID, org_id: ID2 }).success).toBe(false);
  });
});

describe("the follow-up job (decisions 11 to 13)", () => {
  it("needs one fact, not two, and the follow_up block; a first-message job still needs two facts", () => {
    expect(FollowUpJobInput.safeParse({ ...base([fact("f_1")]), follow_up: followUp }).success).toBe(true);
    expect(FollowUpJobInput.safeParse({ ...base([]), follow_up: followUp }).success).toBe(false);
    expect(FollowUpJobInput.safeParse(base([fact("f_1"), fact("f_2")])).success).toBe(false); // no follow_up block
    expect(DraftJobInput.safeParse(base([fact("f_1")])).success).toBe(false);
    expect(DraftJobInput.safeParse(base([fact("f_1"), fact("f_2")])).success).toBe(true);
  });

  it("a follow-up job is also a draft job type-wise: a generator for DraftJobInput accepts it and tells it apart by follow_up", () => {
    const job = FollowUpJobInput.parse({ ...base([fact("f_1")]), follow_up: followUp });
    const asDraftJob: DraftJobInput = job;
    expect("follow_up" in asDraftJob).toBe(true);
    expect(FOLLOWUP_PROMPT_VERSION).toBe("followup-v1");
  });

  it("only two outcome states are eligible, and the first message text is limited like a draft", () => {
    expect(FollowUpContext.safeParse({ ...followUp, outcome: "NONE" }).success).toBe(true);
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED", "x"]) expect(FollowUpContext.safeParse({ ...followUp, outcome }).success).toBe(false);
    expect(FollowUpContext.safeParse({ ...followUp, sent_days_ago: -1 }).success).toBe(false);
    expect(FollowUpContext.safeParse({ ...followUp, sent_days_ago: 367 }).success).toBe(false);
    expect(FollowUpContext.safeParse({ ...followUp, first_message: { ...followUp.first_message, segments: [] } }).success).toBe(false);
    expect(FollowUpContext.safeParse({ ...followUp, channel: "sms" }).success).toBe(false);
  });
});

describe("rule V7 and the two rule lists (decision 12)", () => {
  it("V7 is a rule with plain text; a first message runs six rules, a follow-up seven", () => {
    expect(DraftRule.safeParse("V7").success).toBe(true);
    expect(DraftRule.safeParse("V8").success).toBe(false);
    expect(DRAFT_RULE_TEXT.V7).toMatch(/follow-up/i);
    expect([...DRAFT_RULES_FIRST_MESSAGE]).toEqual(["V1", "V2", "V3", "V4", "V5", "V6"]);
    expect([...DRAFT_RULES_FOLLOW_UP]).toEqual(["V1", "V2", "V3", "V4", "V5", "V6", "V7"]);
    expect(Object.keys(DRAFT_RULE_TEXT).sort()).toEqual([...DraftRule.options].sort());
  });
});

describe("views stay readable before phase D (optional fields)", () => {
  it("DraftSequence is 1, 2 or 3 (3 = an answer to a reply, CR-018 F4)", () => {
    expect(DraftSequence.safeParse(1).success).toBe(true);
    expect(DraftSequence.safeParse(2).success).toBe(true);
    expect(DraftSequence.safeParse(3).success).toBe(true);
    expect(DraftSequence.safeParse(4).success).toBe(false);
    expect(DraftSequence.safeParse(0).success).toBe(false);
  });

  it("the history and queue rows and the message view parse with and without the new fields", () => {
    const history = { id: ID, version: 1, state: "DRAFT_READY", created_at: at };
    expect(DraftHistoryItem.safeParse(history).success).toBe(true);
    expect(DraftHistoryItem.safeParse({ ...history, sequence: 2 }).success).toBe(true);
    expect(DraftHistoryItem.safeParse({ ...history, sequence: 3 }).success).toBe(true);
    expect(DraftHistoryItem.safeParse({ ...history, sequence: 4 }).success).toBe(false);
    const queue = { id: ID, company_id: ID2, company_name: "Northwind", domain: "northwind.example", country: "GB", version: 1, state: "DRAFT_READY", score: null, flags: [], waiting_since: at };
    expect(DraftQueueItem.safeParse(queue).success).toBe(true);
    expect(DraftQueueItem.safeParse({ ...queue, sequence: 2 }).success).toBe(true);
    const message = { id: ID, draft_id: ID2, company_id: "c_1", company_name: "Northwind", domain: "northwind.example", country: "GB", channel: "email", sent_on: "2026-12-10", sent_by_you: true, outcome: null, outcome_at: null, follow_up_on: null, follow_up_due: false, company_note: null, can_update: true, created_at: at };
    expect(OutreachMessageView.safeParse(message).success).toBe(true);
    expect(OutreachMessageView.safeParse({ ...message, sequence: 1, follow_up_draft: { draft: null, can_request: true, reason: null } }).success).toBe(true);
    expect(OutreachMessageView.safeParse({ ...message, follow_up_draft: { draft: { id: ID, state: "DRAFT_READY", version: 1 }, can_request: true, reason: null } }).success).toBe(true);
    expect(OutreachMessageView.safeParse({ ...message, follow_up_draft: { draft: { id: ID, state: "NOPE", version: 1 }, can_request: true, reason: null } }).success).toBe(false);
  });

  it("FollowUpDraftState and FollowUpOf have the documented shapes, and DraftView accepts follow_up_to", () => {
    expect(FollowUpDraftState.safeParse({ draft: null, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE }).success).toBe(true);
    expect(FollowUpDraftState.safeParse({ draft: null, can_request: false }).success).toBe(false);
    const of = { outreach_id: ID, first_draft_id: ID2, sent_on: "2026-12-10", channel: "linkedin", outcome: null };
    expect(FollowUpOf.safeParse(of).success).toBe(true);
    expect(FollowUpOf.safeParse({ ...of, outcome: "NO_REPLY" }).success).toBe(true);
    expect(FollowUpOf.safeParse({ ...of, channel: "sms" }).success).toBe(false);
    expect(DraftView.shape.follow_up_to.safeParse(of).success).toBe(true);
    expect(DraftView.shape.follow_up_to.safeParse(null).success).toBe(true);
    expect(DraftView.shape.follow_up_to.safeParse(undefined).success).toBe(true);
    expect(DraftView.shape.sequence.safeParse(2).success).toBe(true);
    expect(DraftWarning.safeParse("FOLLOW_UP_NOT_NEEDED").success).toBe(true);
  });
});

describe("fixed messages and audit", () => {
  it("are plain sentences without dashes or markup and say nothing about a person", () => {
    const messages = [FOLLOW_UP_OUTCOME_MESSAGE, FOLLOW_UP_EXISTS_MESSAGE, FOLLOW_UP_ALREADY_SENT_MESSAGE, FOLLOW_UP_BLOCKED_MESSAGE, FOLLOW_UP_FACTS_MESSAGE, FOLLOW_UP_ROLE_MESSAGE, FOLLOW_UP_NOT_NEEDED_MESSAGE, FOLLOW_UP_NOTE];
    expect(new Set(messages).size).toBe(messages.length);
    for (const m of messages) {
      expect(m.length).toBeGreaterThan(20);
      expect(m).not.toMatch(/[–—<>]/);
    }
    expect(FOLLOW_UP_NOTE).toMatch(/nothing is sent/i);
  });

  it("one audit action: the request", () => {
    expect([...FOLLOW_UP_AUDIT_ACTIONS]).toEqual(["FOLLOWUP_DRAFT_REQUESTED"]);
  });
});
