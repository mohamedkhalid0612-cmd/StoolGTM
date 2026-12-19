/**
 * Draft contract: the draft job (PRD v2.2 §7.7 "Draft job: input and output") and Milestone 5, drafting and human approval.
 * Owner: coordinator. Workstreams import from here and ask the coordinator for changes (project-docs/coordination.md §3).
 * The design decisions behind the M5 parts are in project-docs/m5-kickoff.md (binding for every session).
 *
 * Rules that live in CODE, never only in a prompt (PRD §13.3, P5, P7, P9):
 *  - the six validator rules (V1 to V6) run in plain code before any person sees a draft;
 *  - the state machine (`DRAFT_TRANSITIONS`) is the only way a draft changes state;
 *  - only a person holding the Reviewer role (or Admin) approves, rejects or revokes; the AI has no tools and never changes a state;
 *  - a record in Germany needs a ticked consent confirmation before Approve works (F5), in the button AND in the API;
 *  - nothing is sent by the product: there is no send route, and `SENT` is never a target of a transition in M5 (F1 stays off).
 */
import { z } from "zod";
import { DraftSequence, DraftState, PersonaBand, PersonaScoreState, ProvenanceLabel } from "./status";
import { SNIPPET_MAX_CHARS } from "./research";
import { DraftOutreach, FollowUpOf } from "./outreach";

const Id = z.string().min(1);
const IsoDateTime = z.iso.datetime({ offset: true });
const IsoDate = z.iso.date();

// ---------------------------------------------------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------------------------------------------------

/** A short message: at most this many segments (sentences or questions). */
export const DRAFT_MAX_SEGMENTS = 12;
/** One segment is one sentence or one question. */
export const DRAFT_SEGMENT_MAX_CHARS = 500;
/** FR-DRF-4: the first try plus ONE regeneration. A second failed validation ends in NEEDS_RESOLUTION. */
export const DRAFT_MAX_ATTEMPTS = 2;
/** Rule R6 of the PRD: fewer than 2 usable verified facts means no draft at all. */
export const DRAFT_MIN_FACTS = 2;
/** The AI is given at most this many citable facts. */
export const DRAFT_MAX_FACTS = 40;
/** One export call carries at most this many drafts (a CSV, never a bulk approve). */
export const DRAFT_EXPORT_MAX = 100;

// ---------------------------------------------------------------------------------------------------------------------
// The draft itself (what the AI returns and what is stored)
// ---------------------------------------------------------------------------------------------------------------------

export const DraftSegment = z.object({
  type: z.enum(["statement", "question", "sender_statement"]),
  text: z.string().min(1).max(DRAFT_SEGMENT_MAX_CHARS),
  fact_ids: z.array(z.string().min(1)),
});
export type DraftSegment = z.infer<typeof DraftSegment>;

export const DraftOutput = z.object({
  draft_id: z.string().min(1),
  company_id: z.string().min(1),
  version: z.number().int().min(1),
  subject: z.string().min(1).max(200),
  segments: z.array(DraftSegment).min(1).max(DRAFT_MAX_SEGMENTS),
  validator: z.object({ passed: z.boolean(), errors: z.array(z.string()) }),
});
export type DraftOutput = z.infer<typeof DraftOutput>;

/** What Claude returns when drafting (before validation by code). */
export const DraftProposal = z.object({
  subject: z.string().min(1).max(200),
  segments: z.array(DraftSegment).min(1).max(DRAFT_MAX_SEGMENTS),
});
export type DraftProposal = z.infer<typeof DraftProposal>;

// ---------------------------------------------------------------------------------------------------------------------
// The draft job (the seam between the backend and the AI session)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A fact the AI may cite: ONLY VERIFIED_SOURCE or REGISTRY, not stale, not conflicting (PRD §7.7). Hypotheses, USER_SUPPLIED values, stale and
 * conflicting facts are never given to the AI as facts.
 */
export const DraftFact = z.object({
  id: Id,
  claim: z.string().min(1),
  label: z.enum(["VERIFIED_SOURCE", "REGISTRY"]),
  snippet: z.string().min(1).max(SNIPPET_MAX_CHARS),
  source_url: z.url(),
  retrieved_at: IsoDateTime,
  published_on: IsoDate.optional(),
});
export type DraftFact = z.infer<typeof DraftFact>;

/** The selected offer(s) of the ICP (M4d), reduced to what a message may say about the sender. One or two (P-36). */
export const DraftOfferContext = z.object({
  kind: z.string().min(1),
  name: z.string().min(1),
  headline: z.string().min(1),
  description: z.string().min(1),
  cta: z.string().min(1),
});
export type DraftOfferContext = z.infer<typeof DraftOfferContext>;

/**
 * The four questions a CR-014 reader rates. Written out here because persona-score.ts imports this file (a test checks the two lists are the same).
 */
export const DRAFT_READER_CRITERIA = ["RELEVANCE", "CLARITY", "TRUST", "ACTION"] as const;

/**
 * Prompt draft-v3 (owner decision P-44, 2026-12-14): what the readers of the previous version rated lowest, computed by CODE from the stored persona
 * result (lib/domain/reader-feedback.ts). Only criterion names and averages: no reader comment, role or other text the AI wrote reaches the draft
 * prompt. Present only when the previous version's latest finished scoring was below High.
 */
export const DraftReaderFeedback = z.object({
  /** The version the readers rated. */
  from_version: z.number().int().min(1),
  band: z.enum(["MEDIUM", "LOW"]),
  /** Lowest average first: every criterion that averaged below 4 of 5, or the single lowest one when none did. */
  weak: z
    .array(z.object({ criterion: z.enum(DRAFT_READER_CRITERIA), average: z.number().min(1).max(5) }))
    .min(1)
    .max(DRAFT_READER_CRITERIA.length),
});
export type DraftReaderFeedback = z.infer<typeof DraftReaderFeedback>;

/** Input of the draft job. Company level only: no contact person, no email address, no personal data. The AI has no tools. */
export const DraftJobInput = z.object({
  company: z.object({
    id: Id,
    name: z.string().min(1),
    domain: z.string().min(1),
    country: z.string().length(2),
  }),
  icp_version: z.number().int().min(1),
  facts: z.array(DraftFact).min(DRAFT_MIN_FACTS).max(DRAFT_MAX_FACTS),
  offers: z.array(DraftOfferContext).min(1).max(2),
  /**
   * Prompt draft-v2 (owner decision P-43, 2026-12-13): the ICP's pain points, what the sender's ideal customers usually struggle with (at most 6,
   * cleaned by the server: no contact detail, no instruction-like text). They are NOT facts about the company and can never be cited: the writer may
   * use one only to choose a question, and the validator treats them as guesses (V4). Absent when the ICP has none.
   */
  icp: z
    .object({
      pain_points: z.array(z.string().min(1).max(300)).max(6),
    })
    .optional(),
  /** Prompt draft-v3 (owner decision P-44, 2026-12-14): how readers rated the version this one replaces, when that was below High. Absent otherwise. */
  reader_feedback: DraftReaderFeedback.optional(),
  /** Role category used to choose the angle. It is not a fact to cite. */
  audience_role: z.string().trim().min(1).max(80).optional(),
  /** Anonymized business topics from recent public activity, for choosing a question. */
  professional_topics: z.array(z.string().trim().min(1).max(80)).max(4).optional(),
});
export type DraftJobInput = z.infer<typeof DraftJobInput>;


// ---------------------------------------------------------------------------------------------------------------------
// The validator (six rules, run by code)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The draft validator rules (PRD §13.3 and FR-DRF-3). Named V1 to V7 so they are never mixed up with the PRD's business rules R1 to R15
 * (rule R6 there is "fewer than 2 usable verified facts"). V1 to V6 check every draft. V7 (CR-015 phase D, kickoff decision 12) checks the FOLLOW-UP only:
 * a first message is never checked against V7 and its stored results never contain it.
 */
export const DraftRule = z.enum(["V1", "V2", "V3", "V4", "V5", "V6", "V7", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"]);
export type DraftRule = z.infer<typeof DraftRule>;

/** The rules that run on a first message (sequence 1), in order. */
export const DRAFT_RULES_FIRST_MESSAGE: readonly DraftRule[] = ["V1", "V2", "V3", "V4", "V5", "V6"];
/** The rules that run on a follow-up (sequence 2), in order: the six plus V7. */
export const DRAFT_RULES_FOLLOW_UP: readonly DraftRule[] = ["V1", "V2", "V3", "V4", "V5", "V6", "V7"];

/** The rules that run on an ANSWER to a reply (sequence 3, CR-018 phase F4): A1 to A10 (see replies.ts `ANSWER_RULES`). V1 to V7 do not run on an answer: it states no new fact about the company. */
export const DRAFT_RULES_REPLY: readonly DraftRule[] = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10"];

export const DRAFT_RULE_TEXT: Record<DraftRule, string> = {
  V1: "Every sentence about the company cites at least one verified fact.",
  V2: "No cited fact is out of date or in conflict with another source.",
  V3: "Numbers, dates and names match the quote they cite.",
  V4: "A guess appears only as a question, never as a statement.",
  V5: "No email address is called verified.",
  V6: "No unproven claim about the sender's own results.",
  V7: "A follow-up never claims a reply, a call, a meeting or an agreement that did not happen.",
  A1: "The only link is the booking link, at most once.",
  A2: "No price, amount of money, discount or currency.",
  A3: "No promise, guarantee or free-of-charge claim.",
  A4: "No words about price, contracts, legal or privacy matters, or about bots.",
  A5: "It does not claim to be a person or a machine.",
  A6: "It does not ask for or offer personal details, attachments or another channel.",
  A7: "It is short: at most 600 characters and six lines.",
  A8: "Every fact about the product comes from the stored evidence or the offer.",
  A9: "It does not copy long text from the prospect's reply.",
  A10: "It is written in English.",
};

export const DraftRuleFailure = z.object({
  rule: DraftRule,
  /** Index of the segment that failed (0-based); null for a rule about the whole draft. */
  segment: z.number().int().min(0).nullable(),
  /** Plain words for the reviewer or the person editing. Never contains the draft text itself. */
  message: z.string().min(1).max(300),
});
export type DraftRuleFailure = z.infer<typeof DraftRuleFailure>;

export const DraftValidation = z.object({
  passed: z.boolean(),
  failures: z.array(DraftRuleFailure).max(100),
});
export type DraftValidation = z.infer<typeof DraftValidation>;

/** The line stored in `DraftOutput.validator.errors` for one failure, for example "V3: 120 does not appear in the quote". */
export function formatDraftFailure(f: DraftRuleFailure): string {
  return `${f.rule}: ${f.message}`;
}

/** What the validator needs to know about every fact id a draft cites, whatever its label (an unknown id fails V1). */
export const DraftValidatorFact = z.object({
  id: Id,
  label: ProvenanceLabel,
  claim: z.string().min(1),
  snippet: z.string().max(SNIPPET_MAX_CHARS).optional(),
  published_on: IsoDate.optional(),
});
export type DraftValidatorFact = z.infer<typeof DraftValidatorFact>;

// ---------------------------------------------------------------------------------------------------------------------
// The state machine (PRD §6.3 draft states and §7.7 transitions)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Allowed next states. The only way a draft changes state. Reading guide:
 *  - GENERATING to VALIDATING to DRAFT_READY is the happy path; the first failed validation goes to REGENERATING then GENERATING again, the
 *    second failed validation to NEEDS_RESOLUTION (FR-DRF-4). An invalid draft is never DRAFT_READY.
 *  - DRAFT_READY to APPROVED, REJECTED or EDITED. EDITED is set on the OLD version when a newer version replaces it: after an edit (the new version
 *    is validated again) or after Write again. In practice it is final (only VOIDED follows); the screens call it "Replaced". The PRD table "Draft states"
 *    describes it as "a reviewer changed the text", which is only one of the two causes.
 *  - APPROVED to EXPORTED (first copy or export) or REVOKED; REVOKED returns to DRAFT_READY (FR-APR-7).
 *  - VOIDED: the company became suppressed (or was blocked) before the draft left the product (FR-SUP-3, AC10): every state that has not been
 *    exported, rejected or voided can move to VOIDED.
 *  - SENT is NOT reachable in M5 (send-after-approval is P1 behind F1, which stays off). A test asserts that no transition leads to SENT.
 */
export const DRAFT_TRANSITIONS: Record<DraftState, readonly DraftState[]> = {
  GENERATING: ["VALIDATING", "VOIDED"],
  VALIDATING: ["DRAFT_READY", "REGENERATING", "NEEDS_RESOLUTION", "VOIDED"],
  REGENERATING: ["GENERATING", "VOIDED"],
  DRAFT_READY: ["APPROVED", "REJECTED", "EDITED", "VOIDED"],
  EDITED: ["VALIDATING", "VOIDED"],
  APPROVED: ["EXPORTED", "REVOKED", "VOIDED"],
  REVOKED: ["DRAFT_READY", "VOIDED"],
  NEEDS_RESOLUTION: ["VOIDED"],
  REJECTED: [],
  VOIDED: [],
  EXPORTED: [],
  SENT: [],
};

export function canDraftTransition(from: DraftState, to: DraftState): boolean {
  return DRAFT_TRANSITIONS[from].includes(to);
}

/** States in which a draft has not left the product yet and the suppression rule may void it (FR-SUP-3). */
export const DRAFT_VOIDABLE_STATES: readonly DraftState[] = (Object.keys(DRAFT_TRANSITIONS) as DraftState[]).filter((s) => DRAFT_TRANSITIONS[s].includes("VOIDED"));

// ---------------------------------------------------------------------------------------------------------------------
// Fixed texts (set by the server, never by the AI or the client)
// ---------------------------------------------------------------------------------------------------------------------

/** FR-DRF-5: shown on every draft in the approval view, added to every email copy and every CSV row. The AI never writes or changes it. */
export const DRAFT_FOOTER_REMINDER =
  "Before you send this: say who you are, add your postal address and give a clear way to opt out. You are responsible for following the law that applies to you.";

/** F5: shown beside the consent box for a record in Germany. */
export const DRAFT_CONSENT_TEXT = "I have confirmed that this company has given prior consent to receive this kind of message.";

// ---------------------------------------------------------------------------------------------------------------------
// API: views
// ---------------------------------------------------------------------------------------------------------------------

/** One cited fact as the approval view shows it beside the sentence (a snapshot taken when the draft was written, see m5-kickoff.md decision 7). */
export const DraftEvidence = z.object({
  fact_id: Id,
  label: ProvenanceLabel,
  claim: z.string().min(1),
  snippet: z.string().max(SNIPPET_MAX_CHARS).optional(),
  source_url: z.url().optional(),
  retrieved_at: IsoDateTime.optional(),
});
export type DraftEvidence = z.infer<typeof DraftEvidence>;

export const DraftSegmentView = DraftSegment.extend({ evidence: z.array(DraftEvidence) });
export type DraftSegmentView = z.infer<typeof DraftSegmentView>;

/** Everything the reviewer should see before deciding (PRD FR-APR-3: "plus warnings"). */
export const DraftWarning = z.enum([
  "INJECTION_TEXT_DETECTED", // the research found instruction-like text on the company's site (AC22)
  "COMPANY_ON_HOLD", // a hold is open on the company: approving is refused until it is released
  "DE_CONSENT_REQUIRED", // the company is in Germany: the consent box must be ticked (F5)
  "SELF_APPROVAL", // the viewer requested this draft and holds the Reviewer role: approving is allowed and logged (F8)
  "RESEARCH_UPDATED", // the company was researched again after this draft was written: the quotes shown are the ones it was checked against
  "FOLLOW_UP_NOT_NEEDED", // CR-015 phase D: a reply, a meeting or a bounce was recorded for the first message this follow-up follows; approve, edit, copy and export are refused, reject works
]);
export type DraftWarning = z.infer<typeof DraftWarning>;

/** What the signed-in person may do with this draft right now (server-computed; the server enforces it again on every call). */
export const DraftPermissions = z.object({
  approve: z.boolean(),
  reject: z.boolean(),
  edit: z.boolean(),
  revoke: z.boolean(),
  copy: z.boolean(),
  export: z.boolean(),
});
export type DraftPermissions = z.infer<typeof DraftPermissions>;

/**
 * CR-014: a one-line summary of the persona scoring of THIS draft version, for the queue row and the approval view. Optional so older answers still
 * parse; `null` when the draft has never been scored. The full result is `GET /api/drafts/[id]/persona-scores` (persona-score.ts). Advisory only:
 * it never changes a state and never blocks Approve.
 */
export const DraftPersonaSummary = z.object({
  state: PersonaScoreState,
  band: PersonaBand.nullable(),
  /** 0 to 100, computed by code; null until the state is READY. */
  overall: z.number().int().min(0).max(100).nullable(),
});
export type DraftPersonaSummary = z.infer<typeof DraftPersonaSummary>;

/** GET /api/drafts/[id]: the approval view. */
export const DraftView = z.object({
  id: Id,
  company_id: Id,
  company_name: z.string().min(1),
  domain: z.string().min(1),
  country: z.string().length(2),
  version: z.number().int().min(1),
  state: DraftState,
  subject: z.string().min(1).max(200),
  segments: z.array(DraftSegmentView).min(1).max(DRAFT_MAX_SEGMENTS),
  footer: z.string().min(1),
  validation: DraftValidation.nullable(),
  warnings: z.array(DraftWarning),
  consent_required: z.boolean(),
  consent_confirmed: z.boolean(),
  /** True when the signed-in person requested this draft (the "you" of the self-approval notice). Never a user id. */
  requested_by_you: z.boolean(),
  approved_at: IsoDateTime.nullable(),
  /** CR-018, optional: who approved this version: a person, or the Autopilot gate (absent in answers written before Autopilot; means a person when `approved_at` is set). Never a user id. */
  approved_via: z.enum(["person", "autopilot"]).nullable().optional(),
  rejection_reason: z.string().nullable(),
  can: DraftPermissions,
  /** CR-014, optional: absent in answers written before persona scoring existed. */
  persona: DraftPersonaSummary.nullable().optional(),
  /** CR-015, optional: Mark as sent state of this draft (absent in answers written before the outreach workspace; see outreach.ts). */
  outreach: DraftOutreach.optional(),
  /** CR-015 phase D, optional: 1 for a first message, 2 for the follow-up (absent in answers written before phase D: means 1). */
  sequence: DraftSequence.optional(),
  /** CR-015 phase D, optional: for a follow-up, the first message it follows (dates, channel and the outcome; no text); null or absent for a first message. */
  follow_up_to: FollowUpOf.nullable().optional(),
  /**
   * CR-018 F4, optional: for an answer (sequence 3), the id of the stored reply it answers; null or absent otherwise. The prospect's text is NOT part of this view (a Researcher may read a draft);
   * the Replies screen (Reviewer and Admin) shows it.
   */
  reply_to_id: Id.nullable().optional(),
  created_at: IsoDateTime,
});
export type DraftView = z.infer<typeof DraftView>;

export const DraftFlag = z.enum(["WARNINGS", "INJECTION", "DE_CONSENT"]);
export type DraftFlag = z.infer<typeof DraftFlag>;

/** One row of the approval queue (drafts waiting for a decision: state DRAFT_READY). */
export const DraftQueueItem = z.object({
  id: Id,
  company_id: Id,
  company_name: z.string().min(1),
  domain: z.string().min(1),
  country: z.string().length(2),
  version: z.number().int().min(1),
  state: DraftState,
  /** The company's score summary (met, not met, unknown); null when no score is stored. */
  score: z.object({ met: z.number().int().min(0), not_met: z.number().int().min(0), unknown: z.number().int().min(0) }).nullable(),
  flags: z.array(DraftFlag),
  /** CR-014, optional: the persona-score summary of this version (see DraftPersonaSummary). */
  persona: DraftPersonaSummary.nullable().optional(),
  /** CR-015 phase D, optional: 1 first message, 2 follow-up, 3 answer to a reply (absent means 1). The queue shows a follow-up with a "Follow-up" tag and an answer with a "Reply" tag. */
  sequence: DraftSequence.optional(),
  waiting_since: IsoDateTime,
});
export type DraftQueueItem = z.infer<typeof DraftQueueItem>;

/**
 * GET /api/drafts/queue (all roles may read; every action is Reviewer or Admin only, a Researcher gets 403). `counts.all` is the number of items;
 * `counts.warnings` is the number of items whose flags include WARNINGS (an injection-flagged draft carries both INJECTION and WARNINGS); `counts.de` is
 * the number whose flags include DE_CONSENT.
 */
export const DraftQueue = z.object({
  items: z.array(DraftQueueItem),
  counts: z.object({ all: z.number().int().min(0), warnings: z.number().int().min(0), de: z.number().int().min(0) }),
});
export type DraftQueue = z.infer<typeof DraftQueue>;

/** One version of a company's draft, for the company page. */
export const DraftHistoryItem = z.object({
  id: Id,
  version: z.number().int().min(1),
  state: DraftState,
  /** CR-015 phase D, optional: 1 first message, 2 follow-up (absent means 1). Versions count per sequence. */
  sequence: DraftSequence.optional(),
  /** CR-018, optional: who approved this version (a person or the Autopilot gate); absent before Autopilot. Never a user id. */
  approved_via: z.enum(["person", "autopilot"]).nullable().optional(),
  created_at: IsoDateTime,
});
export type DraftHistoryItem = z.infer<typeof DraftHistoryItem>;

/** GET /api/companies/[id]/drafts: first messages first (sequence 1), then the follow-up (sequence 2); inside each, newest version first. */
export const CompanyDrafts = z.object({ company_id: Id, drafts: z.array(DraftHistoryItem) });
export type CompanyDrafts = z.infer<typeof CompanyDrafts>;

// ---------------------------------------------------------------------------------------------------------------------
// API: requests
// ---------------------------------------------------------------------------------------------------------------------

/**
 * POST /api/drafts/generate (Researcher or Admin; a person who holds only the Reviewer role gets 403, PRD §5.2 permission matrix). Allowed only when the
 * company is RESEARCHED, has no hold and a selected offer exists.
 */
export const GenerateDraftInput = z.object({ company_id: z.uuid() });
export type GenerateDraftInput = z.infer<typeof GenerateDraftInput>;

/** 202 in development, when the AI step waits in the file queue (CR-004). Production answers 201 with the DraftView. */
export const GenerateDraftPending = z.object({ status: z.literal("waiting_for_ai"), task_id: z.uuid(), message: z.string() });
export type GenerateDraftPending = z.infer<typeof GenerateDraftPending>;

/** GET /api/drafts/generate/[taskId]. `done` carries the draft; a draft that failed twice is `done` with state NEEDS_RESOLUTION (never ready). */
export const DraftTaskStatus = z.union([
  GenerateDraftPending.extend({ last_error: z.string().optional() }),
  z.object({ status: z.literal("done"), draft: DraftView }),
  z.object({ status: z.literal("failed"), error: z.object({ code: z.string(), message: z.string() }) }),
]);
export type DraftTaskStatus = z.infer<typeof DraftTaskStatus>;

/**
 * PUT /api/drafts/[id] (Reviewer or Admin): an edit makes a NEW version. The server validates it with the same six rules BEFORE saving anything:
 * an edit that fails is refused with the plain reasons (VALIDATION_FAILED) and saves nothing, so an invalid draft never exists. The old
 * version stays as it was.
 *
 * Response shapes (pinned 2026-12-10 from the backend routes, so the screens and the tests agree):
 *  - PUT edit, POST approve, reject and revoke answer 200 with the updated `DraftView` (for an edit: the NEW version).
 *  - A failed edit answers 400 VALIDATION_FAILED. `error.fields` is keyed `subject` or `segments.<index>` (0-based) and each value is the failure line(s)
 *    from `formatDraftFailure`, for example "V3: 120 does not appear in the quote." (several failures on one key are joined by a space).
 */
export const EditDraftInput = z.object({
  subject: z.string().trim().min(1).max(200),
  segments: z.array(DraftSegment).min(1).max(DRAFT_MAX_SEGMENTS),
});
export type EditDraftInput = z.infer<typeof EditDraftInput>;

/** POST /api/drafts/[id]/approve (Reviewer or Admin). `consent_confirmed: true` is required for a record in Germany (F5), else 409 CONFLICT. */
export const ApproveDraftInput = z.object({ consent_confirmed: z.boolean().optional() });
export type ApproveDraftInput = z.infer<typeof ApproveDraftInput>;

/** POST /api/drafts/[id]/reject (Reviewer or Admin). Asks for a reason. */
export const RejectDraftInput = z.object({ reason: z.string().trim().min(3).max(500) });
export type RejectDraftInput = z.infer<typeof RejectDraftInput>;

/** POST /api/drafts/[id]/revoke (Reviewer or Admin): APPROVED back to DRAFT_READY, only before the first copy or export. Empty body. */
export const RevokeDraftInput = z.object({});
export type RevokeDraftInput = z.infer<typeof RevokeDraftInput>;

export const DraftCopyFormat = z.enum(["email", "linkedin"]);
export type DraftCopyFormat = z.infer<typeof DraftCopyFormat>;

/**
 * POST /api/drafts/[id]/copy (Reviewer or Admin): the text to put on the clipboard. "email" is the subject, the message and the footer reminder;
 * "linkedin" is the message only, trimmed to a message style, without the subject and without the email footer (PRD §6.6). The first copy or export of
 * an APPROVED draft moves it to EXPORTED; copying an EXPORTED draft again is allowed and logged (m5-kickoff.md decision 12).
 */
export const CopyDraftInput = z.object({ format: DraftCopyFormat });
export type CopyDraftInput = z.infer<typeof CopyDraftInput>;

export const CopyDraftResponse = z.object({ format: DraftCopyFormat, text: z.string().min(1), draft: DraftView });
export type CopyDraftResponse = z.infer<typeof CopyDraftResponse>;

/**
 * POST /api/drafts/export (Reviewer or Admin): a CSV of the chosen APPROVED (or already EXPORTED) drafts of THIS organization only. Not a bulk approve.
 * The answer is NOT JSON: 200 with the CSV text as the body, `Content-Type: text/csv; charset=utf-8` and a `Content-Disposition: attachment; filename="..."`
 * header (pinned 2026-12-10).
 */
export const ExportDraftsInput = z.object({ draft_ids: z.array(z.uuid()).min(1).max(DRAFT_EXPORT_MAX) });
export type ExportDraftsInput = z.infer<typeof ExportDraftsInput>;

/**
 * The CSV columns, in this order. No person's name, email address or phone number is exported (company level only). Every cell that starts with
 * `=`, `+`, `-` or `@` is neutralised (a leading apostrophe) so a spreadsheet never runs it as a formula.
 */
export const DRAFT_CSV_COLUMNS = ["company", "domain", "country", "draft_version", "subject", "message", "footer_reminder", "approved_at", "cited_facts"] as const;

// ---------------------------------------------------------------------------------------------------------------------
// Audit (insert-only audit_events, FR-LOG-1 and FR-LOG-3)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Audit actions written by M5. The details hold ids, the version, the format and the failed rule NUMBERS only, never the draft text, a subject or a
 * quote. DRAFT_APPROVED also records the reviewer, the time, the version, the cited fact ids and `self_approved` (F8).
 */
export const M5_AUDIT_ACTIONS = [
  "DRAFT_REQUESTED",
  "DRAFT_VALID",
  "DRAFT_INVALID",
  "DRAFT_OPENED",
  "DRAFT_EDITED",
  "DRAFT_APPROVED",
  "DRAFT_REJECTED",
  "DRAFT_REVOKED",
  "DRAFT_COPIED",
  "DRAFT_EXPORTED",
  "DRAFT_VOIDED",
  "CONSENT_GATE_SHOWN",
  "CONSENT_MISSING",
] as const;
export type M5AuditAction = (typeof M5_AUDIT_ACTIONS)[number];
