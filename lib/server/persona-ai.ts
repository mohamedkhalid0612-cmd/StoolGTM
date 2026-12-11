/**
 * The AI half of persona scoring (CR-014), chosen from environment variables exactly like drafts (draft-ai.ts):
 *
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY. The AI step is a task in the local file queue (.dev-ai/, kind "persona_score"); Claude Code answers when asked.
 *  - AI_PROVIDER=mock         development and tests only (needs the mock scorer of WS-AI, see persona-seam.ts `scorers`).
 *  - AI_PROVIDER=anthropic    PRODUCTION. Needs ANTHROPIC_API_KEY (paid use only after the owner's approval).
 *  - anything else            AI_NOT_CONFIGURED (503). We never invent a score when the AI is not set up.
 *
 * Everything after the AI answer (the shape check, the one retry, the numbers, the state, the audit) is the same code in every mode (persona-service.ts).
 * The scorer has no tools; it can only return a proposal of five readers and their ratings. It never supplies a number. Draft text, quotes and the answer
 * never go into a log or an error from here.
 */
import { randomUUID } from "node:crypto";
import { AiTaskPending } from "@/lib/ai/icp";
import type { PersonaJobInput, PersonaScoreProposal } from "@/lib/contracts";
import { createTask, DevQueueDisabledError, queueRoot } from "./dev-ai-queue";
import { ApiError } from "./errors";
import { buildPersonaTaskFields, scorePersonas, scorers, type PersonaScorer } from "./persona-seam";

export interface PersonaAi {
  /**
   * Asks for one proposal and checks its SHAPE (a `PersonaShapeError` when it is wrong). Throws AiTaskPending when the development queue took the task.
   * `previous` holds the plain reasons the first answer was refused (never the answer text); it is given on the one retry.
   */
  score(job: PersonaJobInput, previous?: readonly string[]): Promise<PersonaScoreProposal>;
}

let override: PersonaAi | null = null;

/** Tests replace the AI half (no queue, no keys). */
export function setPersonaAi(a: PersonaAi | null): void {
  override = a;
}

/** Who is asking: the development queue stores it in the task so the answer is saved for the right organization, draft and attempt. */
export interface PersonaRequestContext {
  orgId: string;
  userId: string | null;
  companyDomain: string;
  draftId: string;
  draftVersion: number;
  attemptId: string;
  today: string;
}

const around = (scorer: PersonaScorer): PersonaAi => ({ score: (job, previous) => scorePersonas(job, scorer, previous) });

/** A scorer that never answers directly: it writes a task for Claude Code and reports "pending" (CR-004). */
function queueScorer(ctx: PersonaRequestContext, root: string): PersonaScorer {
  return {
    async propose(request) {
      const id = randomUUID();
      createTask(root, {
        id,
        org_id: ctx.orgId,
        user_id: ctx.userId ?? "automatic",
        website: ctx.companyDomain,
        domain: ctx.companyDomain,
        warnings: [],
        ...buildPersonaTaskFields(request),
        // The queue keeps only what it needs to finish the task: the answer is checked later against a job built again from the database.
        input: { siteDomain: ctx.companyDomain, pages: [], today: ctx.today },
        persona: { attempt_id: ctx.attemptId, draft_id: ctx.draftId, draft_version: ctx.draftVersion },
      });
      throw new AiTaskPending(id);
    },
  };
}

/**
 * The AI half for one request. Throws a plain AI_NOT_CONFIGURED (503) when the provider cannot score: the service asks for the AI BEFORE it writes
 * anything, so a server without an AI uses no attempt and leaves no row.
 */
export function resolvePersonaAi(ctx: PersonaRequestContext, env: Record<string, string | undefined> = process.env): PersonaAi {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";
  const notSetUp = new ApiError("AI_NOT_CONFIGURED", "Scoring a draft with likely readers is not set up on this server yet.");

  if (provider === "mock") {
    if (production || !scorers.mock) throw notSetUp;
    return around(scorers.mock());
  }
  if (provider === "claude-code") {
    if (production) throw notSetUp;
    try {
      return around(queueScorer(ctx, queueRoot(env)));
    } catch (e) {
      if (e instanceof DevQueueDisabledError) throw notSetUp;
      throw e;
    }
  }
  if (provider === "anthropic" && env.ANTHROPIC_API_KEY && scorers.anthropic) return around(scorers.anthropic(env.ANTHROPIC_API_KEY));
  throw notSetUp;
}
