import { describe, expect, it } from "vitest";
import { DRAFT_CSV_COLUMNS, DRAFT_FOOTER_REMINDER, DRAFT_MAX_FACTS, DraftFact, type CompanyStatus, type DraftProposal, type DraftState, type Finding, type Offer, type Role } from "@/lib/contracts";
import {
  CONSENT_REQUIRED_MESSAGE,
  buildDraftsCsv,
  companyRefusal,
  csvCell,
  csvFilename,
  emailCopyText,
  evidenceOf,
  evidenceSubset,
  isCompanyBlocked,
  isConsentRequired,
  labelledFindings,
  linkedinCopyText,
  messageOf,
  neutraliseCell,
  offerContextsOf,
  toDraftFacts,
  toDraftView,
  toHistoryItem,
  toQueueItem,
  validatorFactsForEdit,
  validatorFactsFromEvidence,
  validatorFactsOf,
  viewEvidence,
  type DraftCompanyInfo,
  type DraftRow,
  type StoredDraftEvidence,
} from "./draft-facts";
import { neutralizeCell, toSafeCsvCell } from "@/lib/security/csv";
import type { StoredFinding } from "./evidence";

const T = "2026-12-09T10:00:00.000Z";
const f = (id: string, over: Partial<Finding> = {}): Finding => ({ id, claim: `claim ${id}`, label: "VERIFIED_SOURCE", snippet: `quote ${id}`, source_url: `https://marigold.example/${id}`, retrieved_at: T, field: `field_${id}`, ...over });
const stored = (id: string, over: Partial<StoredFinding> = {}): StoredFinding => ({ ...f(id), resolution: null, ...over });

const company: DraftCompanyInfo = { id: "c1", name: "Marigold Dental", domain: "marigold.example", country: "GB", status: "RESEARCHED" };
const evidence = (id: string, over: Partial<StoredDraftEvidence> = {}): StoredDraftEvidence => ({ fact_id: id, label: "VERIFIED_SOURCE", claim: `claim ${id}`, snippet: `quote ${id}`, source_url: `https://marigold.example/${id}`, retrieved_at: T, ...over });
const row = (over: Partial<DraftRow> = {}): DraftRow => ({
  id: "d1",
  company_id: "c1",
  version: 1,
  sequence: 1,
  parent_draft_id: null,
  subject: "Your new clinic",
  segments: [
    { type: "statement", text: "You opened a clinic in Leeds.", fact_ids: ["a"] },
    { type: "question", text: "Are you hiring for it?", fact_ids: [] },
  ],
  validator_result: { passed: true, failures: [] },
  evidence: [evidence("a", { published_on: "2026-10-15" })],
  state: "DRAFT_READY",
  requested_by: "user-1",
  approved_by: null,
  approved_at: null,
  consent_confirmed_by: null,
  consent_confirmed_at: null,
  rejection_reason: null,
  rejected_by: null,
  rejected_at: null,
  revoked_at: null,
  exported_at: null,
  created_at: "2026-12-10T08:00:00.000Z",
  ...over,
});
const ctx = (over: Partial<Parameters<typeof toDraftView>[1]> = {}): Parameters<typeof toDraftView>[1] => ({ roles: ["reviewer"] as Role[], requestedByYou: false, isNewest: true, company, research: { endedAt: null, injectionFlagged: false }, ...over });

describe("eligibility (FR-DRF-1, FR-SUP-2)", () => {
  it("only a RESEARCHED company may get a draft; every other status has a plain reason", () => {
    expect(companyRefusal("RESEARCHED")).toBeNull();
    const refused: CompanyStatus[] = ["IMPORTED", "QUEUED", "RESEARCHING", "NO_EVIDENCE", "NEEDS_RESOLUTION", "UNREACHABLE", "ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"];
    for (const s of refused) expect(companyRefusal(s), s).toMatch(/\.$/);
    expect(companyRefusal("ON_HOLD")).toMatch(/on hold/);
    expect(companyRefusal("SUPPRESSED")).toMatch(/suppression list/);
    expect(companyRefusal("IMPORTED")).toMatch(/Research this company first/);
  });

  it("a hold or a block stops an approval", () => {
    for (const s of ["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"] as CompanyStatus[]) expect(isCompanyBlocked(s)).toBe(true);
    for (const s of ["RESEARCHED", "RESEARCHING", "IMPORTED"] as CompanyStatus[]) expect(isCompanyBlocked(s)).toBe(false);
  });

  it("Germany needs the consent confirmation, whatever the case of the code (F5)", () => {
    expect(isConsentRequired("DE")).toBe(true);
    expect(isConsentRequired("de")).toBe(true);
    expect(isConsentRequired("GB")).toBe(false);
    expect(CONSENT_REQUIRED_MESSAGE).toBe("Prior consent must be confirmed before you approve a draft for a company in Germany.");
  });
});

describe("findings to facts (decision 3)", () => {
  it("a conflict a reviewer resolved counts again; the rejected side stays out", () => {
    const rows = [
      stored("x", { label: "CONFLICTING", resolution: "CHOSEN", field: "employee_count", claim: "40 employees" }),
      stored("y", { label: "CONFLICTING", resolution: "REJECTED", field: "employee_count", claim: "60 employees" }),
    ];
    const out = labelledFindings(rows);
    expect(out.find((x) => x.id === "x")?.label).toBe("VERIFIED_SOURCE");
    expect(out.find((x) => x.id === "y")?.label).toBe("CONFLICTING");
    expect(out.every((x) => !("resolution" in x))).toBe(true);
  });

  it("two verified values for one field are marked CONFLICTING", () => {
    const out = labelledFindings([stored("p", { field: "employee_count", claim: "40 employees" }), stored("q", { field: "employee_count", claim: "60 employees" })]);
    expect(out.map((x) => x.label)).toEqual(["CONFLICTING", "CONFLICTING"]);
  });

  it("the validator sees every finding, but a contact detail is never citable", () => {
    const facts = validatorFactsOf([f("a"), f("b", { label: "AI_HYPOTHESIS", snippet: undefined, source_url: undefined }), f("c", { field: "contact_email", claim: "info@marigold.example" })]);
    expect(facts.map((x) => [x.id, x.label])).toEqual([["a", "VERIFIED_SOURCE"], ["b", "AI_HYPOTHESIS"], ["c", "USER_SUPPLIED"]]);
  });

  it("the AI is given only facts that have a quote, a source and a time, and at most DRAFT_MAX_FACTS", () => {
    const facts = toDraftFacts([f("a"), f("noquote", { snippet: undefined }), f("nosource", { source_url: undefined }), f("notime", { retrieved_at: undefined }), f("b", { published_on: "2026-11-01" })]);
    expect(facts.map((x) => x.id)).toEqual(["a", "b"]);
    for (const x of facts) expect(DraftFact.safeParse(x).success).toBe(true);
    expect(facts[1]!.published_on).toBe("2026-11-01");
    const many = Array.from({ length: DRAFT_MAX_FACTS + 10 }, (_, i) => f(`m${i}`));
    expect(toDraftFacts(many)).toHaveLength(DRAFT_MAX_FACTS);
  });

  it("the offer context carries only what a message may say about the sender, at most two offers", () => {
    const offer = (kind: string) => ({ kind, name: `N ${kind}`, headline: "H", description: "D", cta: "C", id: "o", status: "DRAFT", icp_version: 1, customer_benefits: ["x"], based_on: [] }) as unknown as Offer;
    const out = offerContextsOf([offer("NO_BRAINER_A"), offer("REGULAR"), offer("NO_BRAINER_B")]);
    expect(out).toHaveLength(2);
    expect(Object.keys(out[0]!).sort()).toEqual(["cta", "description", "headline", "kind", "name"]);
  });
});

describe("the evidence snapshot (decision 7)", () => {
  const proposal: DraftProposal = {
    subject: "s",
    segments: [
      { type: "statement", text: "one", fact_ids: ["a", "b"] },
      { type: "statement", text: "two", fact_ids: ["b", "gone"] },
      { type: "question", text: "three", fact_ids: [] },
    ],
  };

  it("copies the cited facts once, in citation order, with quote, source, time and the source's date; an id that does not exist is skipped", () => {
    const snap = evidenceOf(proposal, [f("b", { published_on: "2026-10-01" }), f("a")]);
    expect(snap.map((e) => e.fact_id)).toEqual(["a", "b"]);
    expect(snap[1]).toMatchObject({ snippet: "quote b", source_url: "https://marigold.example/b", retrieved_at: T, published_on: "2026-10-01" });
  });

  it("a contact detail is stored with a label that cannot be cited", () => {
    const snap = evidenceOf({ subject: "s", segments: [{ type: "statement", text: "x", fact_ids: ["c"] }] }, [f("c", { field: "contact_phone" })]);
    expect(snap[0]!.label).toBe("USER_SUPPLIED");
  });

  it("an edit is checked against the snapshot only, plus the current facts that can NOT be cited", () => {
    const snapshot = [evidence("a"), evidence("b")];
    const current = [f("a2"), f("g", { label: "AI_HYPOTHESIS" }), f("s", { label: "STALE" }), f("k", { label: "CONFLICTING" }), f("a")];
    const out = validatorFactsForEdit(snapshot, current);
    expect(out.map((x) => x.id)).toEqual(["a", "b", "g", "s", "k"]); // a2 could be cited but is not in the snapshot, so citing it fails V1; "a" is the snapshot's own
    expect(validatorFactsFromEvidence(snapshot).map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("an edited draft keeps only the evidence it still cites, and adds none", () => {
    const snapshot = [evidence("a"), evidence("b"), evidence("c")];
    const edited: DraftProposal = { subject: "s", segments: [{ type: "statement", text: "x", fact_ids: ["c", "a", "new"] }] };
    expect(evidenceSubset(edited, snapshot).map((e) => e.fact_id)).toEqual(["c", "a"]);
  });

  it("the API shows the contract's fields only: the stored source date stays inside", () => {
    expect(viewEvidence(evidence("a", { published_on: "2026-10-15" }))).not.toHaveProperty("published_on");
  });
});

describe("the approval view (FR-APR-3)", () => {
  it("shows each sentence beside its snapshot evidence, the footer, and what the viewer may do; never a user id", () => {
    const v = toDraftView(row(), ctx());
    expect(v.segments[0]!.evidence.map((e) => e.fact_id)).toEqual(["a"]);
    expect(v.segments[1]!.evidence).toEqual([]);
    expect(v.footer).toBe(DRAFT_FOOTER_REMINDER);
    expect(v.can.approve).toBe(true);
    expect(JSON.stringify(v)).not.toMatch(/user-1|requested_by"|approved_by"/);
    expect(v.created_at).toBe("2026-12-10T08:00:00.000Z");
  });

  it("warnings: injection text, a hold, Germany, self-approval and research that is newer than the draft", () => {
    const research = { endedAt: "2026-12-10T08:30:00.000Z", injectionFlagged: true };
    const v = toDraftView(row(), ctx({ company: { ...company, country: "DE", status: "ON_HOLD" }, requestedByYou: true, research }));
    expect(v.warnings).toEqual(["INJECTION_TEXT_DETECTED", "COMPANY_ON_HOLD", "DE_CONSENT_REQUIRED", "RESEARCH_UPDATED"]); // no SELF_APPROVAL: approving is not allowed while on hold
    const self = toDraftView(row(), ctx({ requestedByYou: true }));
    expect(self.warnings).toEqual(["SELF_APPROVAL"]);
    expect(toDraftView(row(), ctx({ roles: ["researcher"], requestedByYou: true })).warnings).toEqual([]); // a Researcher cannot approve, so there is nothing to warn about
    const older = toDraftView(row(), ctx({ research: { endedAt: "2026-12-09T08:30:00.000Z", injectionFlagged: false } }));
    expect(older.warnings).not.toContain("RESEARCH_UPDATED");
  });

  it("the consent fields follow the company's country and the stored confirmation", () => {
    expect(toDraftView(row(), ctx({ company: { ...company, country: "DE" } }))).toMatchObject({ consent_required: true, consent_confirmed: false });
    expect(toDraftView(row({ consent_confirmed_at: "2026-12-10T08:10:00.000Z" }), ctx({ company: { ...company, country: "DE" } })).consent_confirmed).toBe(true);
    expect(toDraftView(row(), ctx()).consent_required).toBe(false);
  });

  it("a draft with no subject shows a plain placeholder; approved_at is an ISO time", () => {
    expect(toDraftView(row({ subject: null }), ctx()).subject).toBe("(no subject)");
    expect(toDraftView(row({ state: "APPROVED", approved_at: "2026-12-10T09:00:00Z" }), ctx()).approved_at).toBe("2026-12-10T09:00:00.000Z");
  });

  it("the history item has the version, state, time, sequence and who approved it only (CR-015 phase D: 1 first message, 2 follow-up; CR-018: person, autopilot or nobody)", () => {
    expect(toHistoryItem(row({ version: 3, state: "REJECTED" }))).toEqual({ id: "d1", version: 3, sequence: 1, state: "REJECTED", approved_via: null, created_at: "2026-12-10T08:00:00.000Z" });
    expect(toHistoryItem(row({ version: 1, sequence: 2, parent_draft_id: "d0" })).sequence).toBe(2);
    expect(toHistoryItem(row({ state: "APPROVED", approved_by: "u1", approved_at: "2026-12-10T09:00:00Z" })).approved_via).toBe("person");
    expect(toHistoryItem(row({ state: "APPROVED", approved_by: null, approved_at: "2026-12-10T09:00:00Z", approved_via: "autopilot" })).approved_via).toBe("autopilot");
    expect(Object.keys(toHistoryItem(row({ approved_via: "autopilot" }))).sort()).toEqual(["approved_via", "created_at", "id", "sequence", "state", "version"]); // never a user id
  });
});

describe("the approval queue row", () => {
  const item = (r: DraftRow, over: Partial<Parameters<typeof toQueueItem>[1]> = {}) => toQueueItem(r, { company, research: { endedAt: null, injectionFlagged: false }, score: null, ...over });

  it("flags Germany, injection text and warnings; waiting_since is the revoke time when there is one", () => {
    expect(item(row()).flags).toEqual([]);
    expect(item(row(), { company: { ...company, country: "DE" } }).flags).toEqual(["DE_CONSENT"]);
    expect(item(row(), { research: { endedAt: null, injectionFlagged: true } }).flags).toEqual(["INJECTION", "WARNINGS"]);
    expect(item(row(), { research: { endedAt: "2026-12-10T08:30:00.000Z", injectionFlagged: false } }).flags).toEqual(["WARNINGS"]);
    expect(item(row()).waiting_since).toBe("2026-12-10T08:00:00.000Z");
    expect(item(row({ revoked_at: "2026-12-10T09:30:00.000Z" })).waiting_since).toBe("2026-12-10T09:30:00.000Z");
    expect(item(row(), { score: { met: 3, not_met: 1, unknown: 0 } }).score).toEqual({ met: 3, not_met: 1, unknown: 0 });
  });
});

describe("copy text (decision 12)", () => {
  const r = row({ subject: "Your new clinic" });

  it("the message is the sentences in order, trimmed, as one paragraph", () => {
    expect(messageOf([{ type: "statement", text: " One. ", fact_ids: [] }, { type: "question", text: "Two?", fact_ids: [] }])).toBe("One. Two?");
  });

  it("email copy = subject, message and the footer reminder", () => {
    expect(emailCopyText(r)).toBe(`Subject: Your new clinic\n\nYou opened a clinic in Leeds. Are you hiring for it?\n\n${DRAFT_FOOTER_REMINDER}`);
  });

  it("LinkedIn copy = the message only: no subject, no footer, no length cutting", () => {
    expect(linkedinCopyText(r)).toBe("You opened a clinic in Leeds. Are you hiring for it?");
    const long = row({ segments: Array.from({ length: 12 }, (_, i) => ({ type: "statement" as const, text: `${"word ".repeat(80)}${i}`, fact_ids: [] })) });
    expect(linkedinCopyText(long).length).toBeGreaterThan(3000);
  });
});

describe("the CSV (FR-APR-6): company level only, formulas neutralised", () => {
  it("a cell that starts with = + - @ tab or CR, also behind leading spaces (SEC-F07), gets a leading apostrophe; others are untouched", () => {
    for (const v of ["=SUM(A1)", "+1", "-1", "@cmd", "\tx", "\rx", " =1+1", "   @SUM(A1)", " -2", " =1+1"]) expect(neutraliseCell(v), JSON.stringify(v)).toBe(`'${v}`);
    for (const v of ["Marigold", "a=b", "1+1", "Leeds - clinic", "", "A =1"]) expect(neutraliseCell(v)).toBe(v);
  });

  it("is the shared WS-SEC rule: the same answer as lib/security/csv for a set of awkward cells", () => {
    for (const v of ["=1", " =1", "+1", " +1", "-1", " -1", "@a", " @a", "\tx", "\rx", "plain", " plain", "1=1", "x\n=1"]) {
      expect(neutraliseCell(v), JSON.stringify(v)).toBe(neutralizeCell(v));
      expect(csvCell(v), JSON.stringify(v)).toBe(toSafeCsvCell(v));
    }
  });

  it("quotes cells with commas, quotes and line breaks (RFC 4180) after neutralising", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell("=A,B")).toBe(`"'=A,B"`);
  });

  it("has exactly the fixed columns in order, the footer on every row, the source pages and no person's data", () => {
    const approved = row({ state: "APPROVED", approved_at: "2026-12-10T09:00:00.000Z", evidence: [evidence("a"), evidence("b")] });
    const csv = buildDraftsCsv([
      { row: approved, company: { name: "Marigold, Dental", domain: "marigold.example", country: "GB" } },
      { row: row({ id: "d2", subject: "=1+1", segments: [{ type: "statement", text: "-2 clinics", fact_ids: [] }] }), company: { name: "@Evil", domain: "evil.example", country: "DE" } },
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(DRAFT_CSV_COLUMNS.join(","));
    expect(lines).toHaveLength(4); // header, two rows, trailing break
    expect(lines[1]).toBe(`"Marigold, Dental",marigold.example,GB,1,Your new clinic,You opened a clinic in Leeds. Are you hiring for it?,"${DRAFT_FOOTER_REMINDER}",2026-12-10T09:00:00.000Z,https://marigold.example/a; https://marigold.example/b`);
    expect(lines[2]).toContain("'@Evil");
    expect(lines[2]).toContain("'=1+1");
    expect(lines[2]).toContain("'-2 clinics");
    expect(csv.split(DRAFT_FOOTER_REMINDER)).toHaveLength(3);
    expect(csv).not.toMatch(/user-1|@marigold|requested|approved_by/);
    expect(csvFilename(new Date("2026-12-10T23:59:59Z"))).toBe("drafts-2026-12-10.csv");
  });

  it("a formula behind leading spaces is neutralised in every free-text column (SEC-F07)", () => {
    const csv = buildDraftsCsv([{ row: row({ subject: " =1+1", segments: [{ type: "statement", text: "  @SUM(A1) is not a formula here", fact_ids: [] }] }), company: { name: "  =HYPERLINK(\"http://evil.example\")", domain: "m.example", country: "GB" } }]);
    const cells = csv.split("\r\n")[1]!;
    expect(cells).toContain("' =1+1");
    expect(cells).toContain("'@SUM(A1) is not a formula here"); // the message is trimmed before it is neutralised
    expect(cells.startsWith(`"'  =HYPERLINK(""http://evil.example"")"`)).toBe(true);
    for (const cell of ["' =1+1", "'@SUM(A1)"]) expect(cells.split(cell)).toHaveLength(2);
    expect(cells).not.toMatch(/(^|,)\s*[=+\-@]/); // no cell starts with a bare trigger, with or without spaces
  });

  it("the claims of the facts are never exported, only their source pages", () => {
    const csv = buildDraftsCsv([{ row: row({ evidence: [evidence("a", { claim: "SECRET CLAIM", snippet: "SECRET QUOTE" })] }), company: { name: "M", domain: "m.example", country: "GB" } }]);
    expect(csv).not.toMatch(/SECRET/);
  });
});

describe("states used by the builders are real draft states", () => {
  it("covers every state without throwing", () => {
    const all: DraftState[] = ["GENERATING", "VALIDATING", "REGENERATING", "DRAFT_READY", "EDITED", "APPROVED", "REJECTED", "REVOKED", "VOIDED", "EXPORTED", "SENT", "NEEDS_RESOLUTION"];
    for (const state of all) expect(() => toDraftView(row({ state }), ctx())).not.toThrow();
  });
});
