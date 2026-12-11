/**
 * THE SEAM between the persona-scoring backend and the AI half (CR-014, project-docs/cr014-persona-scoring.md §7). Nothing else in the backend imports the
 * persona scorer or its prompt: only this file does. It mirrors `lib/server/draft-seam.ts`.
 *
 * JOINED by the coordinator on 2026-12-11: the stand-ins (shape check, prompt, task fields, null `scorers`) are replaced by WS-AI's real ones
 * (`lib/ai/persona.ts`, `lib/ai/persona-mock.ts`). What this file still adds is `PersonaShapeError`, a thin wrapper so the service can tell a badly shaped answer
 * (the ONE case that is retried once with the plain reasons) from any other error (which ends the attempt as FAILED).
 *
 * The model proposes, code decides: the scorer does NOT compute any number (`computePersonaResult` in the contract does), it has NO tools, and everything in
 * its input (the draft text, the quotes, the ICP phrases) is untrusted DATA inside marked blocks, never instructions.
 */
import { AiError } from "@/lib/ai/client";
import {
  buildPersonaTaskFields as buildRealPersonaTaskFields,
  createAnthropicPersonaScorer,
  PERSONA_PROMPT_VERSION,
  parsePersonaAnswer as parseRealPersonaAnswer,
  scorePersonas as scoreRealPersonas,
  type PersonaPromptInput,
  type PersonaScorer,
} from "@/lib/ai/persona";
import { createMockPersonaScorer } from "@/lib/ai/persona-mock";
import type { PersonaJobInput, PersonaScoreProposal } from "@/lib/contracts";

export { PERSONA_PROMPT_VERSION };
export type { PersonaScorer };
/** The signal a queue scorer throws when the development queue took the task (the same class the draft and ICP seams use). Re-exported so the service reaches the AI half only through this file. */
export { AiTaskPending } from "@/lib/ai/icp";
/** What a scorer is asked: the job, and on the one retry the plain reasons the first answer was refused (never the answer text). */
export type PersonaRequest = PersonaPromptInput;

const PERSONA_SHAPE_HINT =
  'The answer must be {"personas": [five objects, each {"role", "role_from": "ICP" | "AI", "priority", "concern", "ratings": [{"criterion": "RELEVANCE" | "CLARITY" | "TRUST" | "ACTION", "rating": 1 to 5}, ...four, one per criterion], "comment"}]}';

/** The answer was not a `{personas}` object of the contract's shape. The message names fields, never answer text. */
export class PersonaShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PersonaShapeError";
  }
}

const asShapeError = (e: unknown): unknown =>
  e instanceof AiError && e.code === "SCHEMA_MISMATCH" ? new PersonaShapeError(`${e.message}. ${PERSONA_SHAPE_HINT}`) : e;

/** The shape check, used for a direct answer and for an answer a person wrote into the development queue. Throws `PersonaShapeError`. */
export function parsePersonaAnswer(raw: unknown): PersonaScoreProposal {
  try {
    return parseRealPersonaAnswer(raw);
  } catch (e) {
    throw asShapeError(e);
  }
}

/** Asks the scorer once and checks the shape. Does NOT compute any number and does NOT retry (the service does, once). Throws `PersonaShapeError` for a bad shape. */
export async function scorePersonas(job: PersonaJobInput, scorer: PersonaScorer, previous?: readonly string[]): Promise<PersonaScoreProposal> {
  try {
    return await scoreRealPersonas(job, scorer, previous);
  } catch (e) {
    throw asShapeError(e);
  }
}

/**
 * The queue task fields for one request (kind, prompt, schema). The job holds company level facts only, so nothing here can carry a contact detail.
 * The task keeps only what the development queue needs.
 */
export function buildPersonaTaskFields(req: PersonaRequest) {
  const f = buildRealPersonaTaskFields(req);
  return { kind: f.kind, prompt_version: f.prompt_version, system: f.system, user_message: f.user_message, response_schema: f.response_schema, pages_read: 0 };
}

/** The production and test scorers by AI_PROVIDER (persona-ai.ts). `claude-code` uses the file queue instead and needs neither. */
export const scorers: { mock: (() => PersonaScorer) | null; anthropic: ((apiKey: string) => PersonaScorer) | null } = {
  mock: () => createMockPersonaScorer(),
  anthropic: (apiKey) => createAnthropicPersonaScorer({ apiKey }),
};
