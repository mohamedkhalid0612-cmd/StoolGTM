import { describe, expect, it } from "vitest";
import {
  ApproveDraftInput,
  CITABLE_LABELS,
  CopyDraftInput,
  DRAFT_CSV_COLUMNS,
  DRAFT_FOOTER_REMINDER,
  DRAFT_MAX_ATTEMPTS,
  DRAFT_MAX_SEGMENTS,
  DRAFT_MIN_FACTS,
  DRAFT_RULES_FIRST_MESSAGE,
  DRAFT_RULES_FOLLOW_UP,
  DRAFT_RULES_REPLY,
  DRAFT_RULE_TEXT,
  DRAFT_SEGMENT_MAX_CHARS,
  DRAFT_TRANSITIONS,
  DRAFT_VOIDABLE_STATES,
  DraftFact,
  DraftJobInput,
  DraftOutput,
  DraftProposal,
  DraftQueue,
  DraftRule,
  DraftState,
  DraftTaskStatus,
  DraftView,
  EditDraftInput,
  ExportDraftsInput,
  GenerateDraftInput,
  M5_AUDIT_ACTIONS,
  RejectDraftInput,
  canDraftTransition,
  formatDraftFailure,
} from "./index";

const UUID = "5c6c76ba-9e06-4d15-9cb4-fee8aa18f655";
const NOW = "2026-12-10T09:00:00.000Z";

const fact = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  claim: "Opened a warehouse in Leeds",
  label: "VERIFIED_SOURCE",
  snippet: "our new Leeds warehouse opens in October",
  source_url: "https://northwind.example/news/leeds",
  retrieved_at: NOW,
  ...over,
});

const jobInput = (facts: unknown[]) => ({
  company: { id: "c_1", name: "Northwind", domain: "northwind.example", country: "GB" },
  icp_version: 3,
  facts,
  offers: [{ kind: "REGULAR", name: "Starter", headline: "A clear start", description: "What we do.", cta: "Book a call" }],
});

describe("draft state machine (PRD §6.3 and §7.7)", () => {
  it("lists every state and allows exactly the moves of the PRD diagram", () => {
    expect(Object.keys(DRAFT_TRANSITIONS).sort()).toEqual([...DraftState.options].sort());
    // happy path
    expect(canDraftTransition("GENERATING", "VALIDATING")).toBe(true);
    expect(canDraftTransition("VALIDATING", "DRAFT_READY")).toBe(true);
    expect(canDraftTransition("DRAFT_READY", "APPROVED")).toBe(true);
    expect(canDraftTransition("APPROVED", "EXPORTED")).toBe(true);
    // first failure regenerates, second ends for a person (FR-DRF-4)
    expect(canDraftTransition("VALIDATING", "REGENERATING")).toBe(true);
    expect(canDraftTransition("REGENERATING", "GENERATING")).toBe(true);
    expect(canDraftTransition("VALIDATING", "NEEDS_RESOLUTION")).toBe(true);
    // edit makes a new version that is validated again
    expect(canDraftTransition("DRAFT_READY", "EDITED")).toBe(true);
    expect(canDraftTransition("EDITED", "VALIDATING")).toBe(true);
    // revoke before export returns to ready (FR-APR-7)
    expect(canDraftTransition("APPROVED", "REVOKED")).toBe(true);
    expect(canDraftTransition("REVOKED", "DRAFT_READY")).toBe(true);
  });

  it("never shows an invalid draft as ready and never skips validation or approval", () => {
    expect(canDraftTransition("GENERATING", "DRAFT_READY")).toBe(false);
    expect(canDraftTransition("EDITED", "DRAFT_READY")).toBe(false);
    expect(canDraftTransition("EDITED", "APPROVED")).toBe(false);
    expect(canDraftTransition("NEEDS_RESOLUTION", "DRAFT_READY")).toBe(false);
    expect(canDraftTransition("NEEDS_RESOLUTION", "APPROVED")).toBe(false);
    expect(canDraftTransition("VALIDATING", "APPROVED")).toBe(false);
    expect(canDraftTransition("REGENERATING", "DRAFT_READY")).toBe(false);
  });

  it("exports and approves only the allowed ways (no export of a ready draft, no approve of a rejected one)", () => {
    expect(canDraftTransition("DRAFT_READY", "EXPORTED")).toBe(false);
    expect(canDraftTransition("REVOKED", "EXPORTED")).toBe(false);
    expect(canDraftTransition("REJECTED", "APPROVED")).toBe(false);
    expect(canDraftTransition("REVOKED", "APPROVED")).toBe(false);
    expect(canDraftTransition("EXPORTED", "REVOKED")).toBe(false);
  });

  it("has final states that go nowhere", () => {
    for (const s of ["REJECTED", "VOIDED", "EXPORTED", "SENT"] as const) expect(DRAFT_TRANSITIONS[s]).toEqual([]);
  });

  it("has NO way to reach SENT in M5 (send-after-approval is P1 behind F1, which stays off)", () => {
    for (const s of DraftState.options) expect(DRAFT_TRANSITIONS[s]).not.toContain("SENT");
  });

  it("lets suppression void every draft that has not left the product, and nothing else", () => {
    expect([...DRAFT_VOIDABLE_STATES].sort()).toEqual(["APPROVED", "DRAFT_READY", "EDITED", "GENERATING", "NEEDS_RESOLUTION", "REGENERATING", "REVOKED", "VALIDATING"]);
    for (const s of ["REJECTED", "EXPORTED", "SENT", "VOIDED"] as const) expect(canDraftTransition(s, "VOIDED")).toBe(false);
  });
});

describe("draft validator rules (PRD §13.3)", () => {
  it("has the six rules V1 to V6 for a first message plus V7 for a follow-up (CR-015 phase D), each with a plain sentence", () => {
    expect(DraftRule.options).toEqual(["V1", "V2", "V3", "V4", "V5", "V6", "V7", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"]); // A1 to A10: answers to replies (CR-018 F4)
    expect(DRAFT_RULES_REPLY).toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"]);
    expect(DRAFT_RULES_FIRST_MESSAGE).toEqual(["V1", "V2", "V3", "V4", "V5", "V6"]);
    expect(DRAFT_RULES_FOLLOW_UP).toEqual(["V1", "V2", "V3", "V4", "V5", "V6", "V7"]);
    for (const r of DraftRule.options) expect(DRAFT_RULE_TEXT[r].length).toBeGreaterThan(10);
  });

  it("writes a failure as one line for the stored validator errors", () => {
    expect(formatDraftFailure({ rule: "V3", segment: 1, message: "120 does not appear in the quote." })).toBe("V3: 120 does not appear in the quote.");
  });

  it("allows one regeneration, and needs 2 usable facts", () => {
    expect(DRAFT_MAX_ATTEMPTS).toBe(2);
    expect(DRAFT_MIN_FACTS).toBe(2);
  });
});

describe("draft job input (the AI only ever sees citable facts)", () => {
  it("accepts verified and registry facts", () => {
    expect(DraftJobInput.safeParse(jobInput([fact("f_1"), fact("f_2", { label: "REGISTRY" })])).success).toBe(true);
  });

  it("refuses a hypothesis, a user-supplied value, a stale or a conflicting fact", () => {
    for (const label of ["AI_HYPOTHESIS", "USER_SUPPLIED", "STALE", "CONFLICTING"]) {
      expect(DraftFact.safeParse(fact("f_1", { label })).success).toBe(false);
    }
    expect(CITABLE_LABELS).toEqual(["VERIFIED_SOURCE", "REGISTRY"]);
  });

  it("needs at least 2 facts (PRD R6) and a quote with its source", () => {
    expect(DraftJobInput.safeParse(jobInput([fact("f_1")])).success).toBe(false);
    expect(DraftFact.safeParse(fact("f_1", { snippet: "" })).success).toBe(false);
    expect(DraftFact.safeParse(fact("f_1", { source_url: "not a url" })).success).toBe(false);
  });

  it("carries no person: no contact, email or phone field exists on the company", () => {
    const keys = Object.keys(DraftJobInput.shape.company.shape);
    expect(keys.sort()).toEqual(["country", "domain", "id", "name"]);
  });

  it("needs one or two selected offers", () => {
    const base = jobInput([fact("f_1"), fact("f_2")]);
    expect(DraftJobInput.safeParse({ ...base, offers: [] }).success).toBe(false);
    expect(DraftJobInput.safeParse({ ...base, offers: [base.offers[0], base.offers[0], base.offers[0]] }).success).toBe(false);
  });
});

describe("draft shape limits", () => {
  const seg = (text: string) => ({ type: "statement", text, fact_ids: ["f_1"] });
  it("keeps the PRD example valid", () => {
    expect(
      DraftOutput.safeParse({
        draft_id: "d_9",
        company_id: "c_101",
        version: 1,
        subject: "New Leeds warehouse",
        segments: [seg("Congratulations on opening your Leeds warehouse."), { type: "question", text: "Are you hiring for the new site?", fact_ids: [] }],
        validator: { passed: true, errors: [] },
      }).success,
    ).toBe(true);
  });

  it("refuses too many segments and too long a segment", () => {
    const many = Array.from({ length: DRAFT_MAX_SEGMENTS + 1 }, () => seg("A sentence."));
    expect(DraftProposal.safeParse({ subject: "Hello", segments: many }).success).toBe(false);
    expect(DraftProposal.safeParse({ subject: "Hello", segments: [seg("x".repeat(DRAFT_SEGMENT_MAX_CHARS + 1))] }).success).toBe(false);
    expect(DraftProposal.safeParse({ subject: "Hello", segments: [seg("x".repeat(DRAFT_SEGMENT_MAX_CHARS))] }).success).toBe(true);
  });
});

describe("requests", () => {
  it("generate needs a company id", () => {
    expect(GenerateDraftInput.safeParse({ company_id: UUID }).success).toBe(true);
    expect(GenerateDraftInput.safeParse({ company_id: "c_1" }).success).toBe(false);
    expect(GenerateDraftInput.safeParse({}).success).toBe(false);
  });

  it("approve takes an optional consent flag only", () => {
    expect(ApproveDraftInput.safeParse({}).success).toBe(true);
    expect(ApproveDraftInput.safeParse({ consent_confirmed: true }).success).toBe(true);
    expect(ApproveDraftInput.safeParse({ consent_confirmed: "yes" }).success).toBe(false);
  });

  it("reject asks for a reason", () => {
    expect(RejectDraftInput.safeParse({ reason: "Wrong tone for this company" }).success).toBe(true);
    expect(RejectDraftInput.safeParse({ reason: "  " }).success).toBe(false);
    expect(RejectDraftInput.safeParse({ reason: "x".repeat(501) }).success).toBe(false);
    expect(RejectDraftInput.safeParse({}).success).toBe(false);
  });

  it("edit carries a subject and at least one segment", () => {
    const ok = { subject: "New subject", segments: [{ type: "question", text: "Are you hiring?", fact_ids: [] }] };
    expect(EditDraftInput.safeParse(ok).success).toBe(true);
    expect(EditDraftInput.safeParse({ ...ok, subject: " " }).success).toBe(false);
    expect(EditDraftInput.safeParse({ ...ok, segments: [] }).success).toBe(false);
  });

  it("copy has two formats, not csv", () => {
    expect(CopyDraftInput.safeParse({ format: "email" }).success).toBe(true);
    expect(CopyDraftInput.safeParse({ format: "linkedin" }).success).toBe(true);
    expect(CopyDraftInput.safeParse({ format: "csv" }).success).toBe(false);
  });

  it("export takes a list of draft ids: at least one, at most 100, never an 'all' switch", () => {
    expect(ExportDraftsInput.safeParse({ draft_ids: [UUID] }).success).toBe(true);
    expect(ExportDraftsInput.safeParse({ draft_ids: [] }).success).toBe(false);
    expect(ExportDraftsInput.safeParse({ draft_ids: Array.from({ length: 101 }, () => UUID) }).success).toBe(false);
    expect(ExportDraftsInput.safeParse({ all: true }).success).toBe(false);
  });

  it("has no bulk approve request anywhere in the contract (FR-APR-4)", () => {
    expect(Object.keys(ApproveDraftInput.shape)).toEqual(["consent_confirmed"]); // one draft, one consent flag: no id list, no 'all'
    expect(Object.keys(ExportDraftsInput.shape)).toEqual(["draft_ids"]);
  });
});

describe("views", () => {
  const view = {
    id: "d_9",
    company_id: "c_101",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 2,
    state: "DRAFT_READY",
    subject: "New Leeds warehouse",
    segments: [
      {
        type: "statement",
        text: "Congratulations on opening your Leeds warehouse.",
        fact_ids: ["f_12"],
        evidence: [{ fact_id: "f_12", label: "VERIFIED_SOURCE", claim: "Opened a warehouse in Leeds", snippet: "our new Leeds warehouse opens in October", source_url: "https://northwind.example/news/leeds", retrieved_at: NOW }],
      },
      { type: "question", text: "Are you hiring for the new site?", fact_ids: [], evidence: [] },
    ],
    footer: DRAFT_FOOTER_REMINDER,
    validation: { passed: true, failures: [] },
    warnings: [],
    consent_required: false,
    consent_confirmed: false,
    requested_by_you: true,
    approved_at: null,
    rejection_reason: null,
    can: { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false },
    created_at: NOW,
  };

  it("accepts the approval view of the PRD worked example", () => {
    expect(DraftView.safeParse(view).success).toBe(true);
  });

  it("carries no user id: only 'requested by you' and 'approved at'", () => {
    const keys = Object.keys(DraftView.shape);
    expect(keys.filter((k) => /user|by$|actor/.test(k) && k !== "requested_by_you")).toEqual([]);
  });

  it("takes a waiting-for-AI answer, a draft or a failure from the task poll", () => {
    expect(DraftTaskStatus.safeParse({ status: "waiting_for_ai", task_id: UUID, message: "Waiting for the AI step." }).success).toBe(true);
    expect(DraftTaskStatus.safeParse({ status: "done", draft: view }).success).toBe(true);
    expect(DraftTaskStatus.safeParse({ status: "failed", error: { code: "INTERNAL", message: "x" } }).success).toBe(true);
  });

  it("builds the queue with counts", () => {
    const item = { id: "d_9", company_id: "c_101", company_name: "Northwind", domain: "northwind.example", country: "GB", version: 1, state: "DRAFT_READY", score: { met: 4, not_met: 0, unknown: 0 }, flags: [], waiting_since: NOW };
    expect(DraftQueue.safeParse({ items: [item, { ...item, id: "d_10", score: null, flags: ["DE_CONSENT"] }], counts: { all: 2, warnings: 0, de: 1 } }).success).toBe(true);
  });
});

describe("export and audit", () => {
  it("exports company-level columns only, in a fixed order", () => {
    expect([...DRAFT_CSV_COLUMNS]).toEqual(["company", "domain", "country", "draft_version", "subject", "message", "footer_reminder", "approved_at", "cited_facts"]);
    expect(DRAFT_CSV_COLUMNS.filter((c) => /email|phone|name|person|reviewer|user/i.test(c))).toEqual([]);
  });

  it("has the footer reminder with identity, address and opt-out (FR-DRF-5)", () => {
    expect(DRAFT_FOOTER_REMINDER).toMatch(/who you are/i);
    expect(DRAFT_FOOTER_REMINDER).toMatch(/postal address/i);
    expect(DRAFT_FOOTER_REMINDER).toMatch(/opt out/i);
  });

  it("names the audit events of the PRD and has no 'sent' event", () => {
    for (const a of ["DRAFT_VALID", "DRAFT_INVALID", "DRAFT_OPENED", "DRAFT_APPROVED", "DRAFT_REJECTED", "DRAFT_EXPORTED", "CONSENT_GATE_SHOWN", "CONSENT_MISSING"]) {
      expect(M5_AUDIT_ACTIONS).toContain(a);
    }
    expect(M5_AUDIT_ACTIONS.filter((a) => /(^|_)(SEND|SENT)(_|$)/.test(a))).toEqual([]); // whole words: CONSENT_* is fine
  });
});
