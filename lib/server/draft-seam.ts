/**
 * THE SEAM between the draft backend and the AI half (m5-kickoff.md decision 4). Nothing else in the backend imports the draft generator or
 * `citableFacts`: only this file does.
 *
 * JOINED by the coordinator on 2026-12-10: the backend's stand-ins (own generator interface, shape check, `citableFacts`, a `draft-v1-standin` prompt and
 * empty `generators`) are replaced by WS-AI's real ones (`lib/ai/draft.ts`, `lib/ai/draft-mock.ts`, `citableFacts` in `lib/research/scoring.ts`). The
 * one thing this file still adds is `DraftShapeError`, a thin wrapper so draft-service.ts can tell a badly shaped answer (sent back to whoever wrote it,
 * and NOT counted as a failed validation) from any other error.
 *
 * The model proposes, code decides: `generateDraft` does NOT validate (draft-service.ts runs the six rules), the generator has NO tools, and the facts it
 * is given are citable ones only. Quotes come from websites: they are untrusted DATA inside marked blocks, never instructions.
 */
import { AiError } from "@/lib/ai/client";
import {
  buildDraftTaskFields as buildRealDraftTaskFields,
  createAnthropicDraftGenerator,
  DRAFT_PROMPT_VERSION,
  generateDraft,
  parseDraftAnswer as parseRealDraftAnswer,
  type DraftGenerator,
  type DraftPromptInput,
} from "@/lib/ai/draft";
import { createMockDraftGenerator } from "@/lib/ai/draft-mock";
import {
  buildFollowUpTaskFields as buildRealFollowUpTaskFields,
  createAnthropicFollowUpGenerator,
  generateFollowUp,
  isFollowUpJob,
  routeFollowUp,
} from "@/lib/ai/followup";
import type { DraftProposal } from "@/lib/contracts";
import { FOLLOWUP_PROMPT_VERSION, type FollowUpJobInput } from "@/lib/contracts/followup";

export { citableFacts } from "@/lib/research/scoring";
export { DRAFT_PROMPT_VERSION, FOLLOWUP_PROMPT_VERSION, generateDraft, generateFollowUp, isFollowUpJob };
export type { DraftGenerator };
/** What a generator is asked: the job, and on the one regeneration the rules the first answer broke. */
export type DraftRequest = DraftPromptInput;

const DRAFT_SHAPE_HINT = 'The answer must be {"subject": "...", "segments": [{"type": "statement" | "question" | "sender_statement", "text": "...", "fact_ids": ["..."]}]}';

/** The answer was not a `{subject, segments}` object of the contract's shape. The message names fields, never answer text. */
export class DraftShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftShapeError";
  }
}

/** The shape check, used for a direct answer and for an answer a person wrote into the development queue. */
export function parseDraftAnswer(raw: unknown): DraftProposal {
  try {
    return parseRealDraftAnswer(raw);
  } catch (e) {
    // The message names the fields that are wrong (WS-AI) and states the shape, so whoever writes the answer file in development knows what to fix.
    if (e instanceof AiError && e.code === "SCHEMA_MISMATCH") throw new DraftShapeError(`${e.message}. ${DRAFT_SHAPE_HINT}`);
    throw e;
  }
}

/**
 * The queue task fields for one request (kind, prompt, schema). Never any free text a user typed about the company, or any contact data: the job holds
 * company level facts only.
 * The task keeps only what the development queue needs; the fact ids and the attempt number the AI half also reports are not stored on the task.
 */
export function buildDraftTaskFields(req: DraftRequest) {
  // CR-015 phase D: a job that carries `follow_up` gets the follow-up prompt (`followup-v1`); the task is still of kind "draft".
  const f = isFollowUpJob(req.job) ? buildRealFollowUpTaskFields({ ...req, job: req.job as FollowUpJobInput }) : buildRealDraftTaskFields(req);
  return { kind: f.kind, prompt_version: f.prompt_version, system: f.system, user_message: f.user_message, response_schema: f.response_schema, pages_read: 0 };
}

/** The production and test generators by AI_PROVIDER (draft-ai.ts). `claude-code` uses the file queue instead and needs neither. */
export const generators: { mock: (() => DraftGenerator) | null; anthropic: ((apiKey: string) => DraftGenerator) | null } = {
  mock: () => createMockDraftGenerator(),
  // One generator for both prompts: a job with `follow_up` goes to the follow-up writer, every other job to the first-message writer (unchanged).
  anthropic: (apiKey) => routeFollowUp(createAnthropicDraftGenerator({ apiKey }), createAnthropicFollowUpGenerator({ apiKey })),
};
