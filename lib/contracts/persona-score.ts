/**
 * Persona-score contract: CR-014 (owner request 2026-12-11). PRD v2.2 steps W9a, W10 and W11 and FR-P2-3, built as an ADVISORY check on ONE draft:
 * five likely readers of the message at the prospect company each rate it, so the Reviewer has a measured confidence before approving and sending.
 * Owner: coordinator. Workstreams import from here and ask the coordinator for changes (project-docs/coordination.md §3).
 * The design decisions are in project-docs/cr014-persona-scoring.md (binding for every session).
 *
 *   GET  /api/drafts/[id]/persona-scores            -> PersonaScoreView          all roles that can read the draft (404 for another organization)
 *   POST /api/drafts/[id]/persona-scores            ScorePersonasInput -> PersonaScoreView (201) | PersonaScorePending (202, development queue)
 *                                                   Researcher, Reviewer or Admin; 409 CONFLICT when the draft is not scoreable; 429 RATE_LIMITED
 *                                                   after `PERSONA_SCORE_MAX_PER_VERSION` scorings of that version
 *   GET  /api/drafts/persona-scores/[taskId]        -> PersonaTaskStatus         same people as the POST
 *
 * Rules that live in CODE, never only in a prompt (PRD §13.3, §13.7):
 *  - only a draft that PASSED the six validator rules is scored; a high score never rescues an invalid draft (PRD §13.7);
 *  - the AI returns five reader profiles and whole-number ratings ONLY. Every number a person sees (a persona's 0 to 100 score, the overall score,
 *    the lowest score and the band) is computed here by `computePersonaResult`. A score, band or number sent by the AI is ignored;
 *  - ADVISORY: scoring never changes a draft state, never blocks Approve, never rejects, never edits the text, never picks between drafts, and
 *    nothing is sent. The human decision (W12) is unchanged;
 *  - personas are AI hypotheses about likely readers (PRD §13.7): job titles only, never a named person, no personal data; what they say is shown as
 *    a comment and is never added to a draft by the AI;
 *  - a score belongs to ONE draft version. An edit is a new version and is scored again. The text of the draft is never copied into the audit log.
 */
import { z } from "zod";
import { DraftFact, DraftOfferContext, DraftSegment, DRAFT_MAX_FACTS } from "./draft";
import { DraftState, PersonaBand, PersonaScoreState } from "./status";

const Id = z.string().min(1);
const IsoDateTime = z.iso.datetime({ offset: true });

// ---------------------------------------------------------------------------------------------------------------------
// Limits and the fixed rubric
// ---------------------------------------------------------------------------------------------------------------------

/** The owner asked for five personas per message (2026-12-11). The PRD's earlier idea was ten; five keeps one AI answer short and reviewable. */
export const PERSONA_COUNT = 5;

/** The fixed rubric (the PRD asks for "a defined, tested scoring rubric", §13.7). Every persona rates every criterion once. */
export const PERSONA_CRITERIA = ["RELEVANCE", "CLARITY", "TRUST", "ACTION"] as const;
export const PersonaCriterion = z.enum(PERSONA_CRITERIA);
export type PersonaCriterion = z.infer<typeof PersonaCriterion>;

/** The question each criterion asks, shown on screen and given to the AI as the definition. Asked from the reader's side. */
export const PERSONA_CRITERION_TEXT: Record<PersonaCriterion, string> = {
  RELEVANCE: "Does this matter to my job right now?",
  CLARITY: "Do I understand what is offered after one read?",
  TRUST: "Does it feel specific and honest, not generic or pushy?",
  ACTION: "Is the next step small and easy enough that I would take it?",
};

/** A rating is a whole number from 1 (no) to 5 (yes). */
export const PERSONA_RATING_MIN = 1;
export const PERSONA_RATING_MAX = 5;

export const PERSONA_ROLE_MAX_CHARS = 80;
/** A job title is at most this many words ("Head of Digital Marketing"); a longer string is probably a sentence or a name with a note. */
export const PERSONA_ROLE_MAX_WORDS = 6;
export const PERSONA_TEXT_MAX_CHARS = 300;

/** One automatic scoring after the draft is ready plus two more asked for by a person. Stops a click-until-it-looks-good loop (and caps AI use). */
export const PERSONA_SCORE_MAX_PER_VERSION = 3;

/**
 * The band thresholds. ADVISORY defaults chosen by the coordinator (CR-014 decision P4); the owner can change the numbers, and a minimum-score gate
 * (PRD W8, undecided) is a later decision. They live here so there is one place to change them. A band needs BOTH numbers: one very unhappy reader
 * stops a draft from being HIGH even when the average is good.
 */
export const PERSONA_BAND_THRESHOLDS = {
  HIGH: { overall: 75, lowest: 60 },
  MEDIUM: { overall: 55, lowest: 40 },
} as const;

/** Shown next to every result. Plain words; the score is a hypothesis, not a measurement and not a reply rate. */
export const PERSONA_SCORE_LABEL =
  "An AI estimate made from this company's public facts and your ICP. It is not a prediction of replies, and it does not replace your decision.";

/** Shown when the band is LOW. Never blocks Approve. */
export const PERSONA_LOW_WARNING = "Low confidence: at least one likely reader may not respond well. Read the comments before you decide.";

/** Draft states in which a persona score is useful: the draft passed validation and a person has not finished with it yet. */
export const PERSONA_SCOREABLE_STATES: readonly DraftState[] = ["DRAFT_READY", "EDITED", "APPROVED"] as const;
export const canScorePersonas = (state: DraftState): boolean => PERSONA_SCOREABLE_STATES.includes(state);

// ---------------------------------------------------------------------------------------------------------------------
// What the AI returns (before code checks it and computes the numbers)
// ---------------------------------------------------------------------------------------------------------------------

export const PersonaRating = z.object({
  criterion: PersonaCriterion,
  rating: z.number().int().min(PERSONA_RATING_MIN).max(PERSONA_RATING_MAX),
});
export type PersonaRating = z.infer<typeof PersonaRating>;

/**
 * Contact details and links never belong in a persona (company level only, no personal data): an email address, a web address, a domain name or a phone
 * number. Checked after Unicode compatibility folding (NFKC) so a full-width "＠" or full-width digits count as what they look like. Plain years and ranges
 * such as "2020-2023" or "23+ years" are fine. Used for the role AND for the free-text fields a persona carries.
 */
export function hasContactDetail(value: string): boolean {
  const t = value.normalize("NFKC");
  return (
    /\S@\S/.test(t) ||
    /(https?:\/\/|\bwww\.)/i.test(t) ||
    /[\p{L}\p{N}-]\.(com|org|net|io|co|uk|de|in|ae|my|ai|app|dev)\b/iu.test(t) ||
    /(?:\+\d|\b0\d)[\d\s().-]{7,}\d/.test(t) ||
    /\(\d{2,4}\)[\s.-]?\d{3}[\s.-]?\d{3,4}/.test(t)
  );
}

/**
 * A job title only: a few words, no digit of any script, no email address, no web address, no dotted name such as "jane.doe". A NAMED person ("Jane
 * Smith") cannot be told from a title by a pattern, so that stays the server's persona rule (honorifics and initials are refused there) and the prompt's.
 */
export const PersonaRole = z
  .string()
  .trim()
  .min(2)
  .max(PERSONA_ROLE_MAX_CHARS)
  .refine((v) => !/[@\p{Nd}]/u.test(v.normalize("NFKC")), { message: "A role is a job title: no email address and no digits" })
  .refine((v) => !hasContactDetail(v) && !/[\p{L}\p{N}]\.[\p{L}\p{N}]/u.test(v) && !v.includes(":"), { message: "A role is a job title: no web address, no dotted name" })
  .refine((v) => v.split(/\s+/).length <= PERSONA_ROLE_MAX_WORDS, { message: `A role is at most ${PERSONA_ROLE_MAX_WORDS} words` });

/** The free-text fields of a persona (priority, concern, comment): plain sentences with no contact detail (see `hasContactDetail`). */
const PersonaText = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_TEXT_MAX_CHARS)
  .refine((v) => !hasContactDetail(v), { message: "No email address, phone number or web address in a persona's words" });

/** One reader at the prospect company and how they rated the message. */
export const PersonaAssessment = z.object({
  role: PersonaRole,
  /** "ICP": the role comes from the ICP's decision roles. "AI": the AI proposed it from the company's facts (an AI guess). */
  role_from: z.enum(["ICP", "AI"]),
  /** What this reader cares about most in their job (an AI hypothesis). */
  priority: PersonaText,
  /** What would make this reader ignore a message like this (an AI hypothesis). */
  concern: PersonaText,
  /** Exactly one rating for each criterion, in any order. */
  ratings: z
    .array(PersonaRating)
    .length(PERSONA_CRITERIA.length)
    .refine((r) => new Set(r.map((x) => x.criterion)).size === PERSONA_CRITERIA.length, { message: "Rate each criterion exactly once" }),
  /** One or two plain sentences: how this reader would react. Shown as written; never added to the draft. */
  comment: PersonaText,
});
export type PersonaAssessment = z.infer<typeof PersonaAssessment>;

/**
 * What Claude returns when scoring (before validation by code). Exactly `PERSONA_COUNT` readers with different roles. Unknown fields (a score or a
 * band the AI adds on its own) are dropped by the parser and never used.
 */
export const PersonaScoreProposal = z
  .object({ personas: z.array(PersonaAssessment).length(PERSONA_COUNT) })
  .refine((v) => new Set(v.personas.map((p) => p.role.toLowerCase())).size === PERSONA_COUNT, { message: "The five readers must have different roles", path: ["personas"] });
export type PersonaScoreProposal = z.infer<typeof PersonaScoreProposal>;

// ---------------------------------------------------------------------------------------------------------------------
// The computed result (code only)
// ---------------------------------------------------------------------------------------------------------------------

/** One persona's score: the four ratings (each 1 to 5) mapped to 0 to 100. All 5s = 100, all 4s = 75, all 3s = 50, all 1s = 0. */
export function personaScoreOf(ratings: readonly PersonaRating[]): number {
  const min = PERSONA_CRITERIA.length * PERSONA_RATING_MIN;
  const span = PERSONA_CRITERIA.length * (PERSONA_RATING_MAX - PERSONA_RATING_MIN);
  const sum = ratings.reduce((acc, r) => acc + r.rating, 0);
  return Math.round(((sum - min) / span) * 100);
}

/** The band from the overall (mean) and the lowest persona score. Both numbers must reach a threshold. */
export function personaBandOf(overall: number, lowest: number): PersonaBand {
  const { HIGH, MEDIUM } = PERSONA_BAND_THRESHOLDS;
  if (overall >= HIGH.overall && lowest >= HIGH.lowest) return "HIGH";
  if (overall >= MEDIUM.overall && lowest >= MEDIUM.lowest) return "MEDIUM";
  return "LOW";
}

/** A persona as stored and shown: the AI's profile and rating, the code's score, and the fixed label. */
export const PersonaResultItem = PersonaAssessment.extend({
  /** 0 to 100, computed by code from the ratings. */
  score: z.number().int().min(0).max(100),
  /** Every persona is an AI hypothesis (PRD §13.7). */
  label: z.literal("AI_HYPOTHESIS"),
});
export type PersonaResultItem = z.infer<typeof PersonaResultItem>;

export const PersonaScoreResult = z.object({
  /** The mean of the five persona scores, rounded. */
  overall: z.number().int().min(0).max(100),
  /** The lowest persona score. */
  lowest: z.number().int().min(0).max(100),
  band: PersonaBand,
  personas: z.array(PersonaResultItem).length(PERSONA_COUNT),
});
export type PersonaScoreResult = z.infer<typeof PersonaScoreResult>;

/** Turns a validated AI answer into the stored result. The AI never supplies any of the numbers. */
export function computePersonaResult(proposal: PersonaScoreProposal): PersonaScoreResult {
  const personas: PersonaResultItem[] = proposal.personas.map((p) => ({ ...p, score: personaScoreOf(p.ratings), label: "AI_HYPOTHESIS" as const }));
  const overall = Math.round(personas.reduce((acc, p) => acc + p.score, 0) / personas.length);
  const lowest = Math.min(...personas.map((p) => p.score));
  return { overall, lowest, band: personaBandOf(overall, lowest), personas };
}

// ---------------------------------------------------------------------------------------------------------------------
// The scoring job (the seam between the backend and the AI session)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Input of the persona-scoring job. Company level only: no contact person, no email address, no personal data. The AI has no tools. The facts are the
 * ones the draft CITES (verified or registry only, never stale or conflicting, injection-flagged quotes dropped as for the draft job); the ICP lists
 * hold roles and short phrases, never named people. Everything in it is untrusted data for the model, as in the draft job.
 */
export const PersonaJobInput = z.object({
  draft: z.object({
    id: Id,
    version: z.number().int().min(1),
    subject: z.string().min(1).max(200),
    segments: z.array(DraftSegment).min(1),
  }),
  company: z.object({ name: z.string().min(1), domain: z.string().min(1), country: z.string().length(2) }),
  facts: z.array(DraftFact).min(1).max(DRAFT_MAX_FACTS),
  offers: z.array(DraftOfferContext).min(1).max(2),
  icp: z.object({
    /** First choice for the five readers (the ICP's decision roles, at most 6). The AI fills the missing places from the facts and says so (`role_from: "AI"`). */
    decision_roles: z.array(z.string().min(1).max(300)).max(6),
    pain_points: z.array(z.string().min(1).max(300)).max(6),
    objections: z.array(z.string().min(1).max(300)).max(6),
  }),
});
export type PersonaJobInput = z.infer<typeof PersonaJobInput>;

// ---------------------------------------------------------------------------------------------------------------------
// API: views and requests
// ---------------------------------------------------------------------------------------------------------------------

/**
 * GET /api/drafts/[id]/persona-scores: the scoring of THIS draft version. `state` is the state of the LATEST attempt: `NOT_SCORED` (never asked, for
 * example a draft written before CR-014), `PENDING` (waiting for the AI), `READY`, or `FAILED` (`failure` holds a plain reason; the draft is
 * unaffected and Approve works). `result` is the latest SUCCESSFUL scoring of this version when there is one, so it stays visible while a newer
 * attempt is PENDING or FAILED; READY always has a result.
 */
export const PersonaScoreView = z
  .object({
    draft_id: Id,
    draft_version: z.number().int().min(1),
    state: PersonaScoreState,
    result: PersonaScoreResult.nullable(),
    scored_at: IsoDateTime.nullable(),
    /** The fixed honesty label (`PERSONA_SCORE_LABEL`); shown beside every result. */
    label: z.literal(PERSONA_SCORE_LABEL),
    /** `PERSONA_LOW_WARNING` exactly when the band of `result` is LOW, else null. */
    warning: z.literal(PERSONA_LOW_WARNING).nullable(),
    failure: z.string().nullable(),
    /** How many scorings of this version have been started, and the most allowed (`PERSONA_SCORE_MAX_PER_VERSION`). */
    scorings_used: z.number().int().min(0),
    scorings_max: z.literal(PERSONA_SCORE_MAX_PER_VERSION),
    /** Server-computed: the draft is scoreable, nothing is pending and scorings are left. The server checks again on every call. */
    can_score: z.boolean(),
  })
  .refine((v) => v.state !== "READY" || v.result !== null, { message: "A READY score has a result", path: ["result"] })
  .refine((v) => (v.result?.band === "LOW") === (v.warning !== null), { message: "The low-confidence warning is shown exactly when the band is LOW", path: ["warning"] });
export type PersonaScoreView = z.infer<typeof PersonaScoreView>;

/** POST /api/drafts/[id]/persona-scores. Empty body. */
export const ScorePersonasInput = z.object({});
export type ScorePersonasInput = z.infer<typeof ScorePersonasInput>;

/** 202 in development, when the AI step waits in the file queue (CR-004). Production answers 201 with the PersonaScoreView. */
export const PersonaScorePending = z.object({ status: z.literal("waiting_for_ai"), task_id: z.uuid(), message: z.string() });
export type PersonaScorePending = z.infer<typeof PersonaScorePending>;

/** GET /api/drafts/persona-scores/[taskId]. */
export const PersonaTaskStatus = z.union([
  PersonaScorePending.extend({ last_error: z.string().optional() }),
  z.object({ status: z.literal("done"), scores: PersonaScoreView }),
  z.object({ status: z.literal("failed"), error: z.object({ code: z.string(), message: z.string() }) }),
]);
export type PersonaTaskStatus = z.infer<typeof PersonaTaskStatus>;

// ---------------------------------------------------------------------------------------------------------------------
// Audit (insert-only audit_events, FR-LOG-1 and FR-LOG-3)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Audit actions written by CR-014. The details hold ids, the draft version, the attempt number, the band and the overall number only, never the
 * draft text, a persona's words, a quote or a role.
 */
export const PERSONA_AUDIT_ACTIONS = ["PERSONA_SCORE_REQUESTED", "PERSONA_SCORE_READY", "PERSONA_SCORE_FAILED"] as const;
export type PersonaAuditAction = (typeof PERSONA_AUDIT_ACTIONS)[number];
