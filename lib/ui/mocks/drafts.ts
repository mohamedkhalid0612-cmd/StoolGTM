/**
 * Mock draft routes (Milestone 5), following lib/contracts/draft.ts and project-docs/m5-kickoff.md:
 *   GET  /api/drafts/queue            GET  /api/drafts/:id               GET /api/companies/:id/drafts
 *   POST /api/drafts/generate         GET  /api/drafts/generate/:taskId
 *   POST /api/drafts/follow-up        (CR-015 phase D: the one follow-up of a sent first message; see mocks/followup.ts)
 *   PUT  /api/drafts/:id              POST /api/drafts/:id/approve | reject | revoke | copy        POST /api/drafts/export
 *
 * The real rules (the six validator rules, the state machine, the consent gate, the roles) live in lib/domain and lib/server (WS-BE). This mock only imitates
 * their SHAPE so the screens can be built and shown: `can` follows the viewer's roles and the draft's state, a German draft refuses approval without
 * `consent_confirmed`, only the newest version can be acted on, a failed edit is refused with plain reasons and saves nothing, the first copy moves an
 * approved draft to Exported, and every draft carries the server's footer. The mock never calls an AI and never sends anything.
 *
 * Follow-ups (phase D): a draft has a `sequence` (1 first message, 2 follow-up) and versions count per company AND sequence, so "the newest version" is the
 * newest of its own chain everywhere below. An edit of a follow-up is also checked against V7 (no false familiarity). A follow-up whose first message now has
 * a reply, a meeting or a bounce is refused on approve, edit, copy and export (reject still works) and carries the warning FOLLOW_UP_NOT_NEEDED.
 *
 * Sample set (`?mock-seed=approvals`, add `&mock-roles=researcher` for the read-only view):
 *   Northwind Logistics    clean draft, version 2 ready for review (version 1 was rejected)
 *   Lumen Wholesale        warning: instruction-like text was found on the site and ignored
 *   Falke Logistik GmbH    Germany: Approve needs the consent box
 *   Dunmore Cold Storage   asked for by the signed-in person (self-approval notice) and researched again since
 *   Guesswork Transport    failed the checks twice: needs a person, never shown as ready
 *   Brightfield Packaging  approved     Kestrel Freight  exported
 *   Marlow Dairy           no draft yet; writing one waits for "the AI step" (the 202 path); Oakmere Foods answers at once
 */
import { delay, http, HttpResponse } from "msw";
import type { ApiErrorCode } from "@/lib/contracts/org";
import {
  ApproveDraftInput,
  CopyDraftInput,
  DRAFT_CSV_COLUMNS,
  DRAFT_FOOTER_REMINDER,
  EditDraftInput,
  ExportDraftsInput,
  RejectDraftInput,
  formatDraftFailure,
  type DraftEvidence,
  type DraftFlag,
  type DraftPermissions,
  type DraftQueueItem,
  type DraftRule,
  type DraftSegmentView,
  type DraftView,
  type DraftWarning,
} from "@/lib/contracts/draft";
import type { CompanyDetail } from "@/lib/contracts/company";
import { FOLLOW_UP_FACTS_MESSAGE, FOLLOW_UP_NOT_NEEDED_MESSAGE, FOLLOW_UP_ROLE_MESSAGE, FollowUpDraftInput } from "@/lib/contracts/followup";
import type { DraftSequence, DraftState } from "@/lib/contracts/status";
import { followUpRequestCheck } from "../followup";
import { localToday, viewerTimeZone } from "../date-range";
import { buildEvidence } from "./evidence";
import { claimsFalseFamiliarity, followUpTo, notNeeded, sequenceOfDraft, snapshotFacts, V7_MESSAGE, writeFollowUpDraft } from "./followup";
import { runImport } from "./intake";
import { seedM4d } from "./offers";
import { draftOutreach } from "./outreach";
import { saveMockDb, type MockDb, type MockDraft, type MockOutreach, type MockRun } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

/** A draft id looks like a real one (a UUID), because the contract's export request only accepts UUIDs. */
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const newId = () => globalThis.crypto.randomUUID();

export const MS = { min: 60_000, hour: 3_600_000, day: 86_400_000 };
export const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

// ---------------------------------------------------------------------------------------------------------------------
// The sample set
// ---------------------------------------------------------------------------------------------------------------------

const M5_CSV = [
  "company_name,domain,country,source_of_record,collected_on,employees,contact_role,contact_email,notes",
  "Northwind Logistics,northwind.example,GB,Own CRM export,2026-11-10,120,,,",
  "Lumen Wholesale,lumen-inject.example,GB,Own CRM export,2026-11-10,60,,,",
  "Falke Logistik GmbH,falke-logistik.example,DE,Own CRM export,2026-11-10,85,,,",
  "Dunmore Cold Storage,dunmore.example,GB,Own CRM export,2026-11-10,70,,,",
  "Guesswork Transport,guess.example,GB,Own CRM export,2026-11-10,95,,,",
  "Brightfield Packaging,brightfield-packaging.example,GB,Own CRM export,2026-11-10,140,,,",
  "Kestrel Freight,kestrel.example,IE,Own CRM export,2026-11-10,75,,,",
  "Marlow Dairy,marlow-queue.example,GB,Own CRM export,2026-11-10,110,,,",
  "Oakmere Foods,oakmere.example,GB,Own CRM export,2026-11-10,90,,,",
].join("\n");

export const byDomain = (db: MockDb, part: string) => {
  const c = db.companies.find((x) => x.domain.includes(part));
  if (!c) throw new Error(`no sample company for ${part}`);
  return c;
};

/** Marks a company researched and gives it a finished run, so its company page shows the facts the draft was checked against. */
export function researched(db: MockDb, company: CompanyDetail, n: number) {
  company.status = "RESEARCHED";
  const at = ago(2 * MS.day);
  const run: MockRun = {
    id: `run_m5_${n}`,
    company_id: company.id,
    status: "RESEARCHED",
    message: "Research finished. Pages on the company's own website were read.",
    pages_fetched: 8,
    attempts: 1,
    cancel_requested: false,
    partial: false,
    started_at: at,
    ended_at: at,
    created_at: at,
    log: [],
    polls: 99,
  };
  db.runs.unshift(run);
}

/** The cited facts of a company as the draft stores them (a snapshot: claim, label, quote, source and date). */
function evidenceFor(company: Pick<CompanyDetail, "id" | "domain" | "employees">, ids: readonly string[]): DraftEvidence[] {
  const all = buildEvidence(company).findings;
  return ids.flatMap((id) => {
    const f = all.find((x) => x.id === id);
    if (!f) return [];
    return [
      {
        fact_id: f.id,
        label: f.label,
        claim: f.claim,
        ...(f.snippet ? { snippet: f.snippet } : {}),
        ...(f.source_url ? { source_url: f.source_url } : {}),
        ...(f.retrieved_at ? { retrieved_at: f.retrieved_at } : {}),
      },
    ];
  });
}

type Plain = { type: DraftSegmentView["type"]; text: string; fact_ids: string[] };

function withEvidence(company: Pick<CompanyDetail, "id" | "domain" | "employees">, plain: Plain[]): DraftSegmentView[] {
  return plain.map((p) => ({ ...p, evidence: evidenceFor(company, p.fact_ids) }));
}

/** The words of a sample draft. Facts f_1 to f_4 are the ones the mock research finds (mocks/evidence.ts); f_6 is the AI guess of the "guess" scenario. */
function sampleText(company: CompanyDetail): { subject: string; plain: Plain[] } {
  const guess = company.domain.includes("guess");
  if (guess) {
    return {
      subject: `${company.name} and Ireland`,
      plain: [
        { type: "statement", text: "Your plans to expand into Ireland are well under way.", fact_ids: ["f_6"] },
        { type: "statement", text: "Your website says you run road freight and warehousing across the UK.", fact_ids: ["f_1"] },
        { type: "sender_statement", text: "We offer a free review of where your hiring plan is today, with written recommendations.", fact_ids: [] },
      ],
    };
  }
  return {
    subject: "Your new depot in Leeds",
    plain: [
      { type: "statement", text: "I saw that you are opening a new depot in Leeds early next year.", fact_ids: ["f_3"] },
      { type: "statement", text: "Your careers page says you are hiring HGV drivers and warehouse operatives at all sites.", fact_ids: ["f_4"] },
      { type: "question", text: "Is the new depot changing how you plan recruitment for next year?", fact_ids: [] },
      { type: "sender_statement", text: "We offer a free review of where your hiring plan is today, with written recommendations.", fact_ids: [] },
    ],
  };
}

/** The words of a sample ANSWER to a reply (sequence 3, CR-018 F4): short, no fact about the company, only the organization's own booking link. */
function answerText(): { subject: string; plain: Plain[] } {
  return {
    subject: "Re: your reply",
    plain: [
      { type: "sender_statement", text: "Thanks for coming back to me.", fact_ids: [] },
      { type: "sender_statement", text: "Happy to show you how it works in a short call.", fact_ids: [] },
      { type: "sender_statement", text: "You can pick a time that suits you here: https://cal.com/sample-agency/intro", fact_ids: [] },
    ],
  };
}

export function makeDraft(company: CompanyDetail, over: Partial<MockDraft> & Pick<MockDraft, "id" | "version" | "state">): MockDraft {
  const { subject, plain } = over.sequence === 3 ? answerText() : sampleText(company);
  return {
    company_id: company.id,
    subject,
    segments: withEvidence(company, plain),
    validation: { passed: true, failures: [] },
    warnings: [],
    consent_confirmed: false,
    requested_by: "u_2",
    approved_at: null,
    rejection_reason: null,
    created_at: ago(2 * MS.hour),
    ...over,
  };
}

export function seedM5(db: MockDb, seed: string): void {
  seedM4d(db, "m4d-offers");
  if (db.offers[0]) db.offerSelections[1] = [db.offers[0].id];
  runImport(db, "approval-samples.csv", M5_CSV);
  const domains = ["northwind", "lumen", "falke", "dunmore", "guess", "brightfield-packaging", "kestrel", "marlow", "oakmere"];
  domains.forEach((d, i) => researched(db, byDomain(db, d), i + 1));
  if (seed.startsWith("approvals-empty")) return;

  const northwind = byDomain(db, "northwind");
  const lumen = byDomain(db, "lumen");
  const falke = byDomain(db, "falke");
  const dunmore = byDomain(db, "dunmore");
  const guess = byDomain(db, "guess");
  const bright = byDomain(db, "brightfield-packaging");
  const kestrel = byDomain(db, "kestrel");

  db.drafts = [
    makeDraft(northwind, { id: uuid(1), version: 1, state: "REJECTED", created_at: ago(3 * MS.day), rejection_reason: "The second sentence is too general. Say which roles are open." }),
    makeDraft(northwind, { id: uuid(2), version: 2, state: "DRAFT_READY", created_at: ago(2 * MS.hour) }),
    makeDraft(lumen, { id: uuid(3), version: 1, state: "DRAFT_READY", created_at: ago(5 * MS.hour), warnings: ["INJECTION_TEXT_DETECTED"] }),
    makeDraft(falke, { id: uuid(4), version: 1, state: "DRAFT_READY", created_at: ago(26 * MS.hour) }),
    makeDraft(dunmore, { id: uuid(5), version: 1, state: "DRAFT_READY", created_at: ago(35 * MS.min), requested_by: db.user.id, warnings: ["RESEARCH_UPDATED"] }),
    makeDraft(guess, {
      id: uuid(6),
      version: 1,
      state: "NEEDS_RESOLUTION",
      created_at: ago(4 * MS.hour),
      validation: {
        passed: false,
        failures: [
          { rule: "V4", segment: 0, message: "This sentence states a guess as a fact. A guess may only appear as a question." },
          { rule: "V1", segment: 0, message: "This sentence cites something that is not a verified source." },
        ],
      },
    }),
    makeDraft(bright, { id: uuid(7), version: 1, state: "APPROVED", created_at: ago(7 * MS.hour), approved_at: ago(1 * MS.hour) }),
    makeDraft(kestrel, { id: uuid(8), version: 1, state: "EXPORTED", created_at: ago(2 * MS.day), approved_at: ago(1 * MS.day) }),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Words the mock server sends
// ---------------------------------------------------------------------------------------------------------------------

export const CONSENT_REFUSAL = "Prior consent must be confirmed before you approve a draft for a company in Germany.";
export const NEWER_VERSION = "A newer version exists. Open the newest version to work on it.";
const ROLE_REFUSAL = (what: string) => `Only a reviewer or admin can ${what}.`;
/** Writing a draft is for a researcher or admin (PRD 5.2): a person who holds only the Reviewer role is refused. */
export const WRITE_REFUSAL = "Only a researcher or admin can write a draft.";

const FAIL_STATES: Partial<Record<DraftState, string>> = {
  GENERATING: "This company already has a draft that is being written. Wait for it to finish.",
  VALIDATING: "This company already has a draft that is being checked. Wait for it to finish.",
  REGENERATING: "This company already has a draft that is being written again. Wait for it to finish.",
  EDITED: "The draft changed while you were working. Reload the page and try again.",
  APPROVED: "This company's draft is approved. Revoke the approval first if you want to write a new one.",
  EXPORTED: "This company's draft was already copied or exported, so it can't be replaced.",
};

// ---------------------------------------------------------------------------------------------------------------------
// The checks of an edit (an imitation of the shape of rules V1, V3, V4 and V5; the real ones are in lib/domain/draft-validator.ts)
// ---------------------------------------------------------------------------------------------------------------------

interface EditFailure {
  rule: DraftRule;
  segment: number;
  message: string;
}

function checkEdit(input: EditDraftInput, snapshot: Map<string, DraftEvidence>, followUp = false): EditFailure[] {
  const out: EditFailure[] = [];
  // Rule V7 (a follow-up only): the subject and every sentence must not claim a reply, a call, a meeting or an agreement that did not happen. The reason never
  // contains the text. The subject is keyed `subject`, a sentence `segments.<index>`.
  if (followUp && claimsFalseFamiliarity(input.subject)) out.push({ rule: "V7", segment: -1, message: V7_MESSAGE });
  input.segments.forEach((seg, i) => {
    if (followUp && claimsFalseFamiliarity(seg.text)) out.push({ rule: "V7", segment: i, message: V7_MESSAGE });
    const cited = seg.fact_ids.map((id) => snapshot.get(id));
    if (cited.some((c) => !c)) out.push({ rule: "V1", segment: i, message: "This sentence cites a source that is not part of this draft. You can only cite the sources shown beside it." });
    const known = cited.flatMap((c) => (c ? [c] : []));
    if (seg.type === "statement" && seg.fact_ids.length === 0) out.push({ rule: "V1", segment: i, message: "This sentence says something about the company but cites no source. Choose its source, or turn it into a question." });
    if (known.some((c) => c.label === "AI_HYPOTHESIS")) out.push({ rule: "V4", segment: i, message: "This sentence cites an AI guess. A guess may only appear as a question." });
    if (seg.type === "statement" && known.length > 0) {
      const quotes = known.map((c) => `${c.snippet ?? ""} ${c.claim}`).join(" ");
      const numbers = seg.text.match(/\d+/g) ?? [];
      if (numbers.some((n) => !new RegExp(`(^|\\D)${n}(\\D|$)`).test(quotes))) out.push({ rule: "V3", segment: i, message: "A number in this sentence does not appear in the quote it cites." });
    }
    if (/\S+@\S+\.\S+/.test(seg.text)) out.push({ rule: "V5", segment: i, message: "An email address can't be added to the message." });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// CSV and copy text
// ---------------------------------------------------------------------------------------------------------------------

/** A cell that starts with `=`, `+`, `-` or `@` gets a leading apostrophe, so a spreadsheet never runs it as a formula (m5-kickoff decision 12). */
export function csvCell(value: string): string {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const messageOf = (d: MockDraft) => d.segments.map((s) => s.text).join(" ");

// ---------------------------------------------------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------------------------------------------------

export function draftsHandlers(db: MockDb) {
  const isReviewer = () => db.roles.includes("admin") || db.roles.includes("reviewer");
  const canWrite = () => db.roles.includes("admin") || db.roles.includes("researcher");
  const guard = (reviewerOnly: boolean, what: string) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (reviewerOnly && !isReviewer()) return fail(403, "FORBIDDEN", ROLE_REFUSAL(what));
    return null;
  };
  const notFound = () => fail(404, "NOT_FOUND", "We could not find that.");
  const company = (id: string) => db.companies.find((c) => c.id === id);
  /** The newest version of one chain of a company: the first message (sequence 1) or its follow-up (sequence 2). Versions count per company AND sequence. */
  const newestOf = (companyId: string, sequence: DraftSequence = 1) =>
    db.drafts.filter((d) => d.company_id === companyId && sequenceOfDraft(d) === sequence).sort((a, b) => b.version - a.version)[0];
  const newestOfDraft = (d: MockDraft) => newestOf(d.company_id, sequenceOfDraft(d));

  /** What the signed-in person may do with this draft right now. Only the newest version of its chain can be acted on; a follow-up that is no longer needed can only be rejected. */
  function permissions(d: MockDraft, c: CompanyDetail): DraftPermissions {
    const ok = isReviewer() && newestOfDraft(d)?.id === d.id;
    const ready = d.state === "DRAFT_READY";
    const onHold = c.status === "ON_HOLD";
    const needed = !notNeeded(db, d);
    const out = ok && needed && (d.state === "APPROVED" || d.state === "EXPORTED");
    return { approve: ok && needed && ready && !onHold, reject: ok && ready, edit: ok && needed && ready, revoke: ok && d.state === "APPROVED", copy: out, export: out };
  }

  function toView(d: MockDraft): DraftView {
    const c = company(d.company_id)!;
    const warnings: DraftWarning[] = [...d.warnings];
    const german = c.country === "DE";
    if (german) warnings.push("DE_CONSENT_REQUIRED");
    if (c.status === "ON_HOLD" && d.state === "DRAFT_READY") warnings.push("COMPANY_ON_HOLD");
    const byYou = d.requested_by === db.user.id;
    if (byYou && isReviewer() && d.state === "DRAFT_READY") warnings.push("SELF_APPROVAL");
    if (notNeeded(db, d)) warnings.push("FOLLOW_UP_NOT_NEEDED");
    return {
      id: d.id,
      company_id: d.company_id,
      company_name: c.name,
      domain: c.domain,
      country: c.country,
      version: d.version,
      state: d.state,
      subject: d.subject,
      segments: d.segments,
      footer: DRAFT_FOOTER_REMINDER,
      validation: d.validation,
      warnings,
      consent_required: german,
      consent_confirmed: d.consent_confirmed,
      requested_by_you: byYou,
      approved_at: d.approved_at,
      approved_via: d.approved_at ? (d.approved_via ?? "person") : null, // CR-018: who approved this version
      rejection_reason: d.rejection_reason,
      can: permissions(d, c),
      outreach: draftOutreach(db, d, c), // CR-015: an exported draft can be marked as sent (see mocks/outreach.ts)
      sequence: sequenceOfDraft(d), // CR-015 phase D
      follow_up_to: followUpTo(db, d), // CR-015 phase D: the first message a follow-up follows (null for a first message)
      ...(d.reply_to_id ? { reply_to_id: d.reply_to_id } : {}), // CR-018 F4: the reply an answer answers (the reply's own text is never in a draft view)
      created_at: d.created_at,
    };
  }

  /**
   * The draft a reviewer action is about, or the plain refusal: not found, an older version, or the wrong state. `needed` is true for approve, edit and copy,
   * which a follow-up refuses once a reply, a meeting or a bounce is recorded for its first message (reject and revoke still work).
   */
  function target(id: string, states: readonly DraftState[], wrongState: string, needed = false): { draft: MockDraft; company: CompanyDetail } | Response {
    const draft = db.drafts.find((d) => d.id === id);
    const c = draft ? company(draft.company_id) : undefined;
    if (!draft || !c) return notFound();
    if (newestOfDraft(draft)?.id !== draft.id) return fail(409, "CONFLICT", NEWER_VERSION);
    if (needed && notNeeded(db, draft)) return fail(409, "CONFLICT", FOLLOW_UP_NOT_NEEDED_MESSAGE);
    if (!states.includes(draft.state)) return fail(409, "CONFLICT", wrongState);
    return { draft, company: c };
  }

  function createDraft(c: CompanyDetail): MockDraft {
    const guess = c.domain.includes("guess");
    const previous = newestOf(c.id, 1);
    const base = makeDraft(c, {
      id: newId(),
      version: (previous?.version ?? 0) + 1,
      state: guess ? "NEEDS_RESOLUTION" : "DRAFT_READY",
      created_at: new Date().toISOString(),
      requested_by: db.user.id,
      warnings: c.domain.includes("inject") ? ["INJECTION_TEXT_DETECTED"] : [],
      validation: guess
        ? {
            passed: false,
            failures: [
              { rule: "V4", segment: 0, message: "This sentence states a guess as a fact. A guess may only appear as a question." },
              { rule: "V1", segment: 0, message: "This sentence cites something that is not a verified source." },
            ],
          }
        : { passed: true, failures: [] },
    });
    db.drafts.push(base);
    return base;
  }

  /**
   * The sent first message a follow-up request is about, with its draft and company, or the plain refusal. Order (kickoff D4): who may write, an unknown or
   * not-a-first-message id (404), the outcome, the company, the newest follow-up version; then a selected offer and at least one fact of the first message.
   */
  function followUpTarget(outreachId: string): { row: MockOutreach; first: MockDraft; company: CompanyDetail } | Response {
    if (!canWrite()) return fail(403, "FORBIDDEN", FOLLOW_UP_ROLE_MESSAGE);
    const row = (db.outreach ?? []).find((r) => r.id === outreachId);
    const first = row ? db.drafts.find((d) => d.id === row.draft_id) : undefined;
    const c = row ? company(row.company_id) : undefined;
    // A follow-up message has no follow-up of its own: it answers 404 like an id that does not exist.
    if (!row || !first || !c || sequenceOfDraft(first) !== 1) return notFound();
    const check = followUpRequestCheck({ roles: db.roles, outcome: row.outcome, companyStatus: c.status, newestState: newestOf(c.id, 2)?.state ?? null });
    if (!check.ok) return fail(check.status, check.status === 403 ? "FORBIDDEN" : "CONFLICT", check.message);
    const current = [...db.icpVersions].sort((a, b) => b.version - a.version)[0];
    if (!db.offerSelections[current?.version ?? 0]?.length) return fail(409, "CONFLICT", "Choose an offer first. A draft says only what your selected offer says.");
    if (snapshotFacts(first).length === 0) return fail(409, "CONFLICT", FOLLOW_UP_FACTS_MESSAGE);
    return { row, first, company: c };
  }

  /** Writes the follow-up for a checked request (version 2 of sequence 2 and up is a Write again). */
  function createFollowUp(found: { row: MockOutreach; first: MockDraft; company: CompanyDetail }): MockDraft {
    return writeFollowUpDraft(db, found.row, found.first, found.company, localToday(viewerTimeZone()));
  }

  return [
    http.get("*/api/drafts/queue", () => {
      const denied = guard(false, "see the queue");
      if (denied) return denied;
      const waiting = db.drafts.filter((d) => d.state === "DRAFT_READY" && newestOfDraft(d)?.id === d.id && company(d.company_id));
      const items: DraftQueueItem[] = waiting.map((d) => {
        const c = company(d.company_id)!;
        const flags: DraftFlag[] = [];
        if (d.warnings.includes("INJECTION_TEXT_DETECTED") || d.warnings.includes("RESEARCH_UPDATED")) flags.push("WARNINGS");
        if (d.warnings.includes("INJECTION_TEXT_DETECTED")) flags.push("INJECTION");
        if (c.country === "DE") flags.push("DE_CONSENT");
        return {
          id: d.id,
          company_id: c.id,
          company_name: c.name,
          domain: c.domain,
          country: c.country,
          version: d.version,
          state: d.state,
          score: buildEvidence(c, db.resolutions[c.id]).score.score?.summary ?? null,
          flags,
          sequence: sequenceOfDraft(d), // CR-015 phase D: the queue tags a follow-up
          waiting_since: d.created_at,
        };
      });
      return HttpResponse.json({
        items,
        counts: { all: items.length, warnings: items.filter((i) => i.flags.includes("WARNINGS")).length, de: items.filter((i) => i.flags.includes("DE_CONSENT")).length },
      });
    }),

    http.get("*/api/companies/:id/drafts", ({ params }) => {
      const denied = guard(false, "see drafts");
      if (denied) return denied;
      const c = company(String(params.id));
      if (!c) return notFound();
      // Phase D: the first message's versions first (sequence 1), then the follow-up's (sequence 2); newest version first inside each.
      const drafts = db.drafts
        .filter((d) => d.company_id === c.id)
        .sort((a, b) => sequenceOfDraft(a) - sequenceOfDraft(b) || b.version - a.version)
        .map((d) => ({ id: d.id, version: d.version, state: d.state, sequence: sequenceOfDraft(d), created_at: d.created_at, ...(d.approved_at ? { approved_via: d.approved_via ?? "person" } : {}) })); // CR-018: `approved_via` (the contract's DraftHistoryItem field) is sent for an approved version
      return HttpResponse.json({ company_id: c.id, drafts });
    }),

    http.post("*/api/drafts/generate", async ({ request }) => {
      const denied = guard(false, "write drafts");
      if (denied) return denied;
      if (!canWrite()) return fail(403, "FORBIDDEN", WRITE_REFUSAL);
      const body = (await request.json().catch(() => ({}))) as { company_id?: unknown };
      const c = typeof body.company_id === "string" ? company(body.company_id) : undefined;
      if (!c) return notFound();
      // Eligibility is checked before anything is written or asked of the AI (decision 2): a plain refusal and nothing changes.
      if (c.status !== "RESEARCHED") return fail(409, "CONFLICT", c.status === "ON_HOLD" ? "This company is on hold. Release the hold before writing a draft." : "A draft can only be written for a researched company with at least two facts we can cite.");
      const current = [...db.icpVersions].sort((a, b) => b.version - a.version)[0];
      if (!db.offerSelections[current?.version ?? 0]?.length) return fail(409, "CONFLICT", "Choose an offer first. A draft says only what your selected offer says.");
      const previous = newestOf(c.id, 1);
      const blocked = previous ? FAIL_STATES[previous.state] : undefined;
      if (blocked) return fail(409, "CONFLICT", blocked);
      if (c.domain.includes("queue")) {
        const task = { id: newId(), company_id: c.id, polls: 0, draft_id: null };
        db.draftTasks.push(task);
        saveMockDb();
        return HttpResponse.json({ status: "waiting_for_ai", task_id: task.id, message: "Waiting for the AI step." }, { status: 202 });
      }
      if (process.env.NODE_ENV !== "test") await delay(900);
      const created = createDraft(c);
      saveMockDb();
      return HttpResponse.json(toView(created), { status: 201 });
    }),

    /**
     * CR-015 phase D: the follow-up of a sent FIRST message. Researcher or Admin only (a person who holds only Reviewer gets 403 with the contract's sentence);
     * the refusals are the contract's fixed messages in the order of kickoff D4; a company whose domain contains "queue" answers 202 and a task that the
     * poll route finishes, like a first draft. A call while the newest follow-up version is ready, rejected, revoked, voided or needs a person writes a NEW
     * version (Write again).
     */
    http.post("*/api/drafts/follow-up", async ({ request }) => {
      const denied = guard(false, "write drafts");
      if (denied) return denied;
      if (!canWrite()) return fail(403, "FORBIDDEN", FOLLOW_UP_ROLE_MESSAGE); // the role comes before the body is read, as requireRole does
      const parsed = FollowUpDraftInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose the sent message you want a follow-up for.", { outreach_id: "Choose the sent message you want a follow-up for." });
      const found = followUpTarget(parsed.data.outreach_id);
      if (found instanceof Response) return found;
      if (found.company.domain.includes("queue")) {
        const task = { id: newId(), company_id: found.company.id, polls: 0, draft_id: null, outreach_id: found.row.id };
        db.draftTasks.push(task);
        saveMockDb();
        return HttpResponse.json({ status: "waiting_for_ai", task_id: task.id, message: "Waiting for the AI step." }, { status: 202 });
      }
      if (process.env.NODE_ENV !== "test") await delay(900);
      const created = createFollowUp(found);
      saveMockDb();
      return HttpResponse.json(toView(created), { status: 201 });
    }),

    http.get("*/api/drafts/generate/:taskId", ({ params }) => {
      const denied = guard(false, "write drafts");
      if (denied) return denied;
      const task = db.draftTasks.find((t) => t.id === params.taskId);
      if (!task) return notFound();
      task.polls += 1;
      if (task.polls < 3 && !task.draft_id) return HttpResponse.json({ status: "waiting_for_ai", task_id: task.id, message: "Waiting for the AI step." });
      const c = company(task.company_id);
      if (!c) return notFound();
      if (!task.draft_id) {
        if (task.outreach_id) {
          // A follow-up task: the same checks run again when the answer comes, so a state that changed meanwhile is refused in the server's words.
          const found = followUpTarget(task.outreach_id);
          if (found instanceof Response) return found;
          task.draft_id = createFollowUp(found).id;
        } else task.draft_id = createDraft(c).id;
      }
      saveMockDb();
      const draft = db.drafts.find((d) => d.id === task.draft_id)!;
      return HttpResponse.json({ status: "done", draft: toView(draft) });
    }),

    http.post("*/api/drafts/export", async ({ request }) => {
      const denied = guard(true, "export drafts");
      if (denied) return denied;
      const parsed = ExportDraftsInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose at least one approved draft to export.");
      const chosen = parsed.data.draft_ids.map((id) => db.drafts.find((d) => d.id === id));
      if (chosen.some((d) => !d)) return notFound();
      const drafts = chosen.flatMap((d) => (d ? [d] : []));
      if (drafts.some((d) => notNeeded(db, d))) return fail(409, "CONFLICT", FOLLOW_UP_NOT_NEEDED_MESSAGE);
      if (drafts.some((d) => d.state !== "APPROVED" && d.state !== "EXPORTED")) return fail(409, "CONFLICT", "Only approved drafts can be exported. Nothing was exported.");
      const rows = drafts.map((d) => {
        const c = company(d.company_id)!;
        const cells: Record<(typeof DRAFT_CSV_COLUMNS)[number], string> = {
          company: c.name,
          domain: c.domain,
          country: c.country,
          draft_version: String(d.version),
          subject: d.subject,
          message: messageOf(d),
          footer_reminder: DRAFT_FOOTER_REMINDER,
          approved_at: d.approved_at ?? "",
          cited_facts: [...new Set(d.segments.flatMap((s) => s.fact_ids))].join(" "),
        };
        return DRAFT_CSV_COLUMNS.map((col) => csvCell(cells[col])).join(",");
      });
      for (const d of drafts) if (d.state === "APPROVED") d.state = "EXPORTED";
      saveMockDb();
      return new HttpResponse([DRAFT_CSV_COLUMNS.join(","), ...rows].join("\n"), {
        status: 200,
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="approved-drafts.csv"' },
      });
    }),

    http.get("*/api/drafts/:id", ({ params }) => {
      const denied = guard(false, "see drafts");
      if (denied) return denied;
      const d = db.drafts.find((x) => x.id === params.id);
      return d && company(d.company_id) ? HttpResponse.json(toView(d)) : notFound();
    }),

    http.put("*/api/drafts/:id", async ({ params, request }) => {
      const denied = guard(true, "edit drafts");
      if (denied) return denied;
      const found = target(String(params.id), ["DRAFT_READY"], "Only a draft that is ready for review can be edited.", true);
      if (found instanceof Response) return found;
      const parsed = EditDraftInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const i of parsed.error.issues) fields[i.path.join(".") || "form"] ??= i.message;
        return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", fields);
      }
      const snapshot = new Map<string, DraftEvidence>();
      for (const seg of found.draft.segments) for (const ev of seg.evidence) snapshot.set(ev.fact_id, ev);
      const failures = checkEdit(parsed.data, snapshot, sequenceOfDraft(found.draft) === 2);
      if (failures.length > 0) {
        // Nothing is saved: the old version stays as it was. Pinned shape: `fields` keyed `segments.<index>` (0-based), the value the failure
        // line(s) from `formatDraftFailure` ("V3: ..."), several on one key joined by a space.
        const fields: Record<string, string> = {};
        for (const f of failures) {
          const key = f.segment < 0 ? "subject" : `segments.${f.segment}`;
          const line = formatDraftFailure({ rule: f.rule, segment: f.segment < 0 ? null : f.segment, message: f.message });
          fields[key] = fields[key] ? `${fields[key]} ${line}` : line;
        }
        return fail(400, "VALIDATION_FAILED", "The new text did not pass our checks, so nothing was saved.", fields);
      }
      const next: MockDraft = {
        ...found.draft,
        id: newId(),
        version: found.draft.version + 1,
        state: "DRAFT_READY",
        subject: parsed.data.subject,
        segments: parsed.data.segments.map((s) => ({ ...s, evidence: s.fact_ids.flatMap((id) => (snapshot.has(id) ? [snapshot.get(id)!] : [])) })),
        validation: { passed: true, failures: [] },
        consent_confirmed: false,
        approved_at: null,
        rejection_reason: null,
        created_at: new Date().toISOString(),
      };
      found.draft.state = "EDITED"; // the version that was edited is history now (the list shows it as "Replaced")
      db.drafts.push(next);
      saveMockDb();
      return HttpResponse.json(toView(next));
    }),

    http.post("*/api/drafts/:id/approve", async ({ params, request }) => {
      const denied = guard(true, "approve drafts");
      if (denied) return denied;
      const found = target(String(params.id), ["DRAFT_READY"], "Only a draft that is ready for review can be approved.", true);
      if (found instanceof Response) return found;
      const parsed = ApproveDraftInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the request.");
      if (found.company.status === "ON_HOLD") return fail(409, "CONFLICT", "This company is on hold. Release the hold before you approve the draft.");
      // F5: a company in Germany needs the consent confirmation, in the button AND here.
      if (found.company.country === "DE" && parsed.data.consent_confirmed !== true) return fail(409, "CONFLICT", CONSENT_REFUSAL);
      found.draft.state = "APPROVED";
      found.draft.approved_at = new Date().toISOString();
      found.draft.approved_via = "person"; // CR-018: a person approved this version
      found.draft.consent_confirmed = found.company.country === "DE";
      saveMockDb();
      return HttpResponse.json(toView(found.draft));
    }),

    http.post("*/api/drafts/:id/reject", async ({ params, request }) => {
      const denied = guard(true, "reject drafts");
      if (denied) return denied;
      const found = target(String(params.id), ["DRAFT_READY"], "Only a draft that is ready for review can be rejected.");
      if (found instanceof Response) return found;
      const parsed = RejectDraftInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Say why you are rejecting it, in at least three characters.", { reason: "Say why you are rejecting it, in at least three characters." });
      found.draft.state = "REJECTED";
      found.draft.rejection_reason = parsed.data.reason;
      saveMockDb();
      return HttpResponse.json(toView(found.draft));
    }),

    http.post("*/api/drafts/:id/revoke", ({ params }) => {
      const denied = guard(true, "revoke approvals");
      if (denied) return denied;
      const found = target(String(params.id), ["APPROVED"], "Only an approved draft can be revoked, and not after it was copied or exported.");
      if (found instanceof Response) return found;
      found.draft.state = "DRAFT_READY";
      found.draft.approved_at = null;
      found.draft.approved_via = null;
      found.draft.consent_confirmed = false;
      saveMockDb();
      return HttpResponse.json(toView(found.draft));
    }),

    http.post("*/api/drafts/:id/copy", async ({ params, request }) => {
      const denied = guard(true, "copy drafts");
      if (denied) return denied;
      const found = target(String(params.id), ["APPROVED", "EXPORTED"], "Only an approved draft can be copied.", true);
      if (found instanceof Response) return found;
      const parsed = CopyDraftInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose email or LinkedIn.");
      const d = found.draft;
      // Email: subject, message and the footer reminder. LinkedIn: the message only. The first copy moves an approved draft to Exported.
      const text = parsed.data.format === "email" ? `Subject: ${d.subject}\n\n${messageOf(d)}\n\n${DRAFT_FOOTER_REMINDER}` : messageOf(d);
      if (d.state === "APPROVED") d.state = "EXPORTED";
      saveMockDb();
      return HttpResponse.json({ format: parsed.data.format, text, draft: toView(d) });
    }),
  ];
}
