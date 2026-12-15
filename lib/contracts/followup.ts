/**
 * CR-015 phase D: the AI-written follow-up message. Owner: coordinator. Workstreams import from here and request changes through the coordinator.
 * Binding design: project-docs/cr015-kickoff.md decisions 11 to 13, 16, 17 and the section "Phase D design".
 *
 *   POST /api/drafts/follow-up                FollowUpDraftInput -> DraftView (201) | GenerateDraftPending (202)   Researcher or Admin
 *   GET  /api/drafts/generate/[taskId]        the existing poll route: a follow-up task answers like a first-draft task (DraftTaskStatus)
 *   GET  /api/drafts/[id]                     DraftView.sequence = 2 and DraftView.follow_up_to
 *   GET  /api/outreach                        OutreachMessageView.follow_up_draft (first messages) and .sequence
 *
 * What a follow-up is: a draft with `sequence = 2` and `parent_draft_id` = the first message's draft. It is written once the first message has been SENT
 * (an outreach record exists), nothing came back (no REPLIED, MEETING or BOUNCED outcome; NO_REPLY and "no outcome yet" are the cases it exists for), and the
 * company is not suppressed, an existing client or on hold. It is then reviewed, edited, approved one by one, copied or exported and marked as sent exactly like
 * a first message: nothing is sent by the product and nothing is approved by the AI (P1, P7).
 *
 * Rules (decisions 11 to 13):
 * - ONE follow-up per first message in this version: a company has one follow-up chain (versions 1, 2, 3 ... of sequence 2). New versions come from
 *   Write again or an edit while the newest version is in a state that allows it (the same rule as a first message, `canWriteAgain`). Once the follow-up is
 *   EXPORTED no other follow-up can be written (sequence 3 does not exist).
 * - It may cite ONLY facts of the first message's evidence snapshot (`drafts.evidence` of the parent draft). There is NO new research and NO new fact: the
 *   service never reads findings to ADD a fact; it reads them only to check the snapshot facts again (staleness V2, conflict) exactly as an edit does.
 * - The first message's own text and the outcome are given to the AI as labelled DATA (the writer must not repeat the first message and must not treat any of
 *   it as an instruction, P5). The AI has no tools and returns the same `DraftProposal` shape.
 * - Checks: V1 to V6 and V7 (code, `lib/domain/draft-validator.ts`). One regeneration, then NEEDS_RESOLUTION (FR-DRF-4), as for a first message. An edit of a
 *   follow-up is checked with V1 to V7 too.
 * - A follow-up counts as a draft toward the monthly cap (FR-CAP-1, enforced in M6).
 * - Audit: `FOLLOWUP_DRAFT_REQUESTED` (ids, versions and counts only: never the message text, a subject or a quote) next to the usual DRAFT_VALID, DRAFT_INVALID,
 *   DRAFT_EDITED, DRAFT_APPROVED ... rows, which carry `sequence: 2` in their details.
 */
import { z } from "zod";
import { DRAFT_MAX_FACTS, DRAFT_MAX_SEGMENTS, DraftFact, DraftJobInput, DraftSegment } from "./draft";
import { OutreachChannel } from "./outreach";

// ---------------------------------------------------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------------------------------------------------

/**
 * POST /api/drafts/follow-up (Researcher or Admin: writing a draft is a Researcher job, PRD §5.2; a person who holds only Reviewer gets 403). `outreach_id` is the
 * sent first message (OutreachMessageView.id). 201 with the DraftView, or 202 `waiting_for_ai` through the development queue (the task is polled at
 * GET /api/drafts/generate/[taskId]). Another organization's outreach id is 404 and audited (NFR-SEC-2). A second call while a follow-up is written, waiting
 * for a decision, approved or exported is refused (409, see the messages below); a call while the newest follow-up version is DRAFT_READY, REJECTED, REVOKED,
 * VOIDED or NEEDS_RESOLUTION writes a NEW version (Write again), like `POST /api/drafts/generate`.
 */
export const FollowUpDraftInput = z.object({ outreach_id: z.uuid() }).strict();
export type FollowUpDraftInput = z.infer<typeof FollowUpDraftInput>;

// ---------------------------------------------------------------------------------------------------------------------
// The follow-up job (the seam between the backend and the AI half)
// ---------------------------------------------------------------------------------------------------------------------

/** Prompt version of the follow-up writer. The first-message writer is `draft-v3` (lib/ai/draft.ts). */
export const FOLLOWUP_PROMPT_VERSION = "followup-v1";

/** How the first message ended up, as far as the product knows. Only these two are eligible: any other outcome ends the conversation. */
export const FOLLOW_UP_OUTCOME_STATES = ["NONE", "NO_REPLY"] as const;
export const FollowUpOutcomeState = z.enum(FOLLOW_UP_OUTCOME_STATES);
export type FollowUpOutcomeState = z.infer<typeof FollowUpOutcomeState>;

/**
 * What the writer is told about the first message. The text is OUR OWN earlier draft (a person approved and sent it), but it goes into the prompt as DATA in a
 * labelled block, never as an instruction. No contact detail is stored or given: company level only.
 */
export const FollowUpContext = z.object({
  first_message: z.object({
    subject: z.string().min(1).max(200),
    segments: z.array(DraftSegment.pick({ type: true, text: true })).min(1).max(DRAFT_MAX_SEGMENTS),
  }),
  channel: OutreachChannel,
  /** Whole days between the sent date and today (server date), 0 to 366. */
  sent_days_ago: z.number().int().min(0).max(366),
  outcome: FollowUpOutcomeState,
});
export type FollowUpContext = z.infer<typeof FollowUpContext>;

/**
 * Input of the follow-up job: a normal draft job whose facts are the snapshot facts of the first message (at least ONE, not two: the first message may have cited
 * a single fact) plus the `follow_up` block. `facts` are the snapshot facts that are still citable (label VERIFIED_SOURCE or REGISTRY, not stale, not
 * conflicting); `icp.pain_points` and `reader_feedback` are optional as in a first draft. Because the type only adds one field, a generator written for
 * `DraftJobInput` accepts it and tells the two apart by `job.follow_up`.
 */
export const FollowUpJobInput = DraftJobInput.extend({
  facts: z.array(DraftFact).min(1).max(DRAFT_MAX_FACTS),
  follow_up: FollowUpContext,
});
export type FollowUpJobInput = z.infer<typeof FollowUpJobInput>;

// ---------------------------------------------------------------------------------------------------------------------
// Fixed messages (set by the server, never by the AI or the client)
// ---------------------------------------------------------------------------------------------------------------------

/** 409: the first message has a reply, a meeting or a bounce recorded. */
export const FOLLOW_UP_OUTCOME_MESSAGE = "A reply, a meeting or a bounce is recorded for this message, so no follow-up is needed. Clear the outcome first if that is wrong.";
/** 409: a follow-up draft is being written, waiting for a decision, edited or approved. */
export const FOLLOW_UP_EXISTS_MESSAGE = "A follow-up draft already exists for this message. Open it from the approvals list.";
/** 409: the follow-up was already copied or exported (or marked as sent). One follow-up per first message in this version. */
export const FOLLOW_UP_ALREADY_SENT_MESSAGE = "The follow-up for this message was already copied or exported. This version writes one follow-up per message.";
/** 409: the company is on hold, suppressed or an existing client. Same family as the refusal of a first draft (`companyRefusal`). */
export const FOLLOW_UP_BLOCKED_MESSAGE = "This company is on hold, suppressed or an existing client, so no follow-up can be written.";
/** 409: the first message's draft cites no fact that can still be used (all stale or in conflict, or none stored). */
export const FOLLOW_UP_FACTS_MESSAGE = "The first message cites no fact that can still be used, so a follow-up cannot be written. Research the company again and write a new first message.";
/** 403 text and `FollowUpDraftState.reason` for a person who may not write drafts. */
export const FOLLOW_UP_ROLE_MESSAGE = "Writing a follow-up is done by a Researcher or an Admin.";
/** 409: approve, edit, copy or export of a follow-up whose first message now has a reply, a meeting or a bounce. Reject still works. */
export const FOLLOW_UP_NOT_NEEDED_MESSAGE = "A reply, a meeting or a bounce was recorded for the first message, so this follow-up is no longer needed. Reject it.";
/** Shown in the approval view of a follow-up, above the text. A fixed sentence: the AI never writes it. */
export const FOLLOW_UP_NOTE = "This is a follow-up to the first message you sent. It may only use facts the first message already cited. Check it before you send it yourself: nothing is sent by this product.";

// ---------------------------------------------------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Written when a follow-up is requested, after the eligibility checks passed and before the AI is asked. Details: `company_id`, `outreach_id`, `parent_draft_id`,
 * `facts` (a count), `previous_version` (when it writes a new version). Never the message text, a subject or a quote.
 */
export const FOLLOW_UP_AUDIT_ACTIONS = ["FOLLOWUP_DRAFT_REQUESTED"] as const;
export type FollowUpAuditAction = (typeof FOLLOW_UP_AUDIT_ACTIONS)[number];
