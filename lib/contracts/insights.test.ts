import { describe, expect, it } from "vitest";
import {
  AskInsightInput,
  AskInsightPending,
  FACT_IDS,
  FactSheet,
  type FactValues,
  INSIGHT_ACTION_RULES,
  INSIGHT_ASKS_PER_DAY,
  INSIGHT_QUESTION_MAX,
  InsightAction,
  InsightAnswer,
  InsightAuditDetails,
  InsightFact,
  InsightModelReply,
  InsightTaskStatus,
  factValues,
  insightActionAllowed,
} from "./insights";
import { CompanyStatus } from "./status";

const at = "2026-12-08T12:00:00.000Z";
const yesNo = new Set(["icp_complete", "shortlist_waiting"]);
const sheet = (over: Partial<Record<(typeof FACT_IDS)[number], number | boolean | null>> = {}) => ({
  as_of: at,
  facts: FACT_IDS.map((id) => ({ id, label: `Label for ${id}`, value: id in over ? over[id] : yesNo.has(id) ? false : 0, unit: yesNo.has(id) ? "yes_no" : "companies" })),
});
const values = (over: Parameters<typeof sheet>[0] = {}): FactValues => factValues(FactSheet.parse(sheet(over)));

describe("asking (G2 S1, G4-4)", () => {
  it("takes one preset or one question of up to 300 characters, never both or neither", () => {
    expect(AskInsightInput.safeParse({ preset: "WHAT_NEXT" }).success).toBe(true);
    expect(AskInsightInput.safeParse({ question: "Why did research fail last week?" }).success).toBe(true);
    expect(AskInsightInput.safeParse({ question: "x".repeat(INSIGHT_QUESTION_MAX) }).success).toBe(true);
    expect(AskInsightInput.safeParse({ question: "x".repeat(INSIGHT_QUESTION_MAX + 1) }).success).toBe(false);
    expect(AskInsightInput.safeParse({ preset: "WHAT_NEXT", question: "and this?" }).success).toBe(false);
    expect(AskInsightInput.safeParse({}).success).toBe(false);
    expect(AskInsightInput.safeParse({ question: "   " }).success).toBe(false);
    expect(AskInsightInput.safeParse({ preset: "SEND_EMAILS" }).success).toBe(false);
    expect(AskInsightInput.safeParse({ preset: "WHAT_NEXT", org_id: "other" }).success).toBe(false);
  });
});

describe("fact sheet (decision 8)", () => {
  it("has one fact per company status", () => {
    for (const s of CompanyStatus.options) expect(FACT_IDS).toContain(`companies_${s.toLowerCase()}`);
  });

  it("holds every fact exactly once", () => {
    expect(FactSheet.safeParse(sheet()).success).toBe(true);
    const s = sheet();
    expect(FactSheet.safeParse({ ...s, facts: s.facts.slice(1) }).success).toBe(false);
    expect(FactSheet.safeParse({ ...s, facts: [...s.facts.slice(1), s.facts[1]] }).success).toBe(false);
    expect(FactSheet.safeParse({ ...s, facts: [...s.facts, { ...s.facts[0], id: "company_names" }] }).success).toBe(false);
  });

  it("values are whole numbers, true or false for yes/no facts, or unknown", () => {
    const f = { id: "holds_open", label: "Open holds", value: 3, unit: "holds" };
    expect(InsightFact.safeParse(f).success).toBe(true);
    expect(InsightFact.safeParse({ ...f, value: null }).success).toBe(true);
    expect(InsightFact.safeParse({ ...f, value: -1 }).success).toBe(false);
    expect(InsightFact.safeParse({ ...f, value: 2.5 }).success).toBe(false);
    expect(InsightFact.safeParse({ ...f, value: true }).success).toBe(false);
    expect(InsightFact.safeParse({ id: "icp_complete", label: "ICP complete", value: 1, unit: "yes_no" }).success).toBe(false);
    expect(InsightFact.safeParse({ ...f, value: "3 holds" }).success).toBe(false);
  });

  it("links stay inside the app", () => {
    const f = { id: "holds_open", label: "Open holds", value: 3, unit: "holds" };
    expect(InsightFact.safeParse({ ...f, href: "/holds" }).success).toBe(true);
    expect(InsightFact.safeParse({ ...f, href: "/companies?status=FAILED" }).success).toBe(true);
    for (const href of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "holds", "/a b"]) expect(InsightFact.safeParse({ ...f, href }).success).toBe(false);
  });
});

describe("next steps: roles and preconditions", () => {
  it("every action has a rule", () => {
    expect(Object.keys(INSIGHT_ACTION_RULES).sort()).toEqual([...InsightAction.options].sort());
  });

  it("follow the roles of the API routes", () => {
    const f = values({ icp_complete: true, companies_imported: 4, research_limit_per_month: 500, companies_failed: 1, companies_needs_resolution: 2, holds_open: 1, offers_selected: 1, searches_limit_24h: 25, shortlist_waiting: true, companies_researched: 3 });
    expect(insightActionAllowed("START_RESEARCH", f, ["researcher"])).toBe(true);
    expect(insightActionAllowed("START_RESEARCH", f, ["reviewer"])).toBe(false);
    expect(insightActionAllowed("REVIEW_CONFLICTS", f, ["reviewer"])).toBe(true);
    expect(insightActionAllowed("REVIEW_CONFLICTS", f, ["researcher"])).toBe(false);
    expect(insightActionAllowed("FIND_COMPANIES", f, ["researcher", "reviewer"])).toBe(false);
    expect(insightActionAllowed("FIND_COMPANIES", f, ["reviewer", "admin"])).toBe(true);
    expect(insightActionAllowed("IMPORT_COMPANIES", f, ["reviewer"])).toBe(false);
    expect(insightActionAllowed("REVIEW_RESEARCHED", f, ["reviewer"])).toBe(true);
    expect(insightActionAllowed("CONFIRM_SHORTLIST", f, ["admin"])).toBe(true);
  });

  it("are refused when the numbers do not support them", () => {
    const none = values();
    expect(insightActionAllowed("START_RESEARCH", none, ["admin"])).toBe(false);
    expect(insightActionAllowed("RETRY_FAILED_RESEARCH", none, ["admin"])).toBe(false);
    expect(insightActionAllowed("REVIEW_HOLDS", none, ["admin"])).toBe(false);
    expect(insightActionAllowed("CONFIRM_SHORTLIST", none, ["admin"])).toBe(false);
    expect(insightActionAllowed("CHOOSE_OFFER", none, ["admin"])).toBe(false);
    expect(insightActionAllowed("COMPLETE_ICP", none, ["admin"])).toBe(true);
    expect(insightActionAllowed("COMPLETE_ICP", values({ icp_complete: true }), ["admin"])).toBe(false);
    expect(insightActionAllowed("CHOOSE_OFFER", values({ icp_complete: true }), ["admin"])).toBe(true);
  });

  it("retry is offered only while a failed run can still be tried again (the retry route has no cap check)", () => {
    expect(insightActionAllowed("RETRY_FAILED_RESEARCH", values({ companies_failed: 2, research_retryable: 0 }), ["admin"])).toBe(false);
    expect(insightActionAllowed("RETRY_FAILED_RESEARCH", values({ companies_failed: 2, research_retryable: 1, research_used_this_month: 500, research_limit_per_month: 500 }), ["researcher"])).toBe(true);
  });

  it("starting research stops at the monthly cap; searches stop at the daily limit", () => {
    const capped = values({ icp_complete: true, companies_imported: 4, companies_failed: 2, research_used_this_month: 500, research_limit_per_month: 500 });
    expect(insightActionAllowed("START_RESEARCH", capped, ["admin"])).toBe(false);
    const searched = values({ icp_complete: true, offers_selected: 1, searches_used_24h: 25, searches_limit_24h: 25 });
    expect(insightActionAllowed("FIND_COMPANIES", searched, ["admin"])).toBe(false);
  });
});

describe("model reply and answer (AC69)", () => {
  it("the model returns JSON with these three fields only", () => {
    expect(InsightModelReply.safeParse({ answer: "Start research on 4 imported companies.", fact_ids: ["companies_imported"], next_steps: ["START_RESEARCH"] }).success).toBe(true);
    expect(InsightModelReply.safeParse({ answer: "x", fact_ids: [], next_steps: [], numbers_used: [] }).success).toBe(false);
    expect(InsightModelReply.safeParse({ answer: "", fact_ids: [], next_steps: [] }).success).toBe(false);
  });

  const fact = { id: "companies_imported", label: "Companies waiting for research", value: 4, unit: "companies" };
  const answer = { answer: "Start research on the 4 imported companies.", numbers_used: [fact], next_steps: ["START_RESEARCH"], source: "ai", provider: "claude-code", prompt_version: "insights-v1", as_of: at, asks_used: 3, asks_limit: INSIGHT_ASKS_PER_DAY };

  it("an answer carries the numbers used, at most 3 distinct steps and the question count", () => {
    expect(InsightAnswer.safeParse(answer).success).toBe(true);
    expect(InsightAnswer.safeParse({ ...answer, source: "rules", provider: "mock" }).success).toBe(true);
    expect(InsightAnswer.safeParse({ ...answer, answer: "x".repeat(601) }).success).toBe(false);
    expect(InsightAnswer.safeParse({ ...answer, next_steps: ["START_RESEARCH", "START_RESEARCH"] }).success).toBe(false);
    expect(InsightAnswer.safeParse({ ...answer, next_steps: ["START_RESEARCH", "REVIEW_HOLDS", "IMPORT_COMPANIES", "COMPLETE_ICP"] }).success).toBe(false);
    expect(InsightAnswer.safeParse({ ...answer, next_steps: ["SEND_EMAIL"] }).success).toBe(false);
    expect(InsightAnswer.safeParse({ ...answer, asks_limit: 25 }).success).toBe(false);
  });

  it("the development queue answers 202, then done or failed", () => {
    const pending = { status: "waiting_for_ai", task_id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b", message: "Waiting for the AI", asks_used: 3, asks_limit: 20 };
    expect(AskInsightPending.safeParse(pending).success).toBe(true);
    expect(InsightTaskStatus.safeParse(pending).success).toBe(true);
    expect(InsightTaskStatus.safeParse({ ...answer, status: "done" }).success).toBe(true);
    expect(InsightTaskStatus.safeParse({ status: "failed", error: { code: "AI_FAILED", message: "The AI could not answer." } }).success).toBe(true);
  });

  it("audit details can never hold the question or the reply", () => {
    expect(InsightAuditDetails.safeParse({ preset: null, own_question: true }).success).toBe(true);
    expect(InsightAuditDetails.safeParse({ preset: "WHERE_STUCK", own_question: false, provider: "mock", source: "rules", rejections: ["UNCITED_NUMBER", "CAPABILITY_CLAIM"] }).success).toBe(true);
    expect(InsightAuditDetails.safeParse({ preset: null, own_question: true, question: "What next?" }).success).toBe(false);
    expect(InsightAuditDetails.safeParse({ preset: null, own_question: true, answer: "..." }).success).toBe(false);
  });
});
