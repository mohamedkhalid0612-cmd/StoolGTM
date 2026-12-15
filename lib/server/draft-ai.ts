/**
 * The AI half of M5, chosen from environment variables exactly like offers (offers-ai.ts):
 *
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY. The AI step is a task in the local file queue (.dev-ai/, kind "draft"); Claude Code answers when asked.
 *  - AI_PROVIDER=mock         development and tests only (needs the mock generator of WS-AI, see draft-seam.ts `generators`).
 *  - AI_PROVIDER=anthropic    PRODUCTION. Needs ANTHROPIC_API_KEY (paid use only after the owner's approval).
 *  - anything else            AI_NOT_CONFIGURED (503). We never invent a draft when the AI is not set up.
 *
 * Everything after the AI answer (the six rules, the one regeneration, the state, the audit) is the same code in every mode (draft-service.ts).
 * The generator has no tools; it can only return a proposal. Draft text never goes into a log or an error from here.
 */
import { randomUUID } from "node:crypto";
import { AiTaskPending } from "@/lib/ai/icp";
import type { DraftJobInput, DraftProposal, DraftRuleFailure } from "@/lib/contracts";
import type { FollowUpJobInput } from "@/lib/contracts/followup";
import { createTask, DevQueueDisabledError, queueRoot } from "./dev-ai-queue";
import { ApiError } from "./errors";
import { buildDraftTaskFields, generateDraft, generateFollowUp, generators, isFollowUpJob, type DraftGenerator } from "./draft-seam";

export interface DraftAi {
  /**
   * Asks for one proposal. Throws AiTaskPending when the development queue took the task. Does not check the rules. A job that carries `follow_up` (CR-015 phase D, a
   * `FollowUpJobInput`) is written with the follow-up prompt (`followup-v1`); every other job with the first-message prompt, exactly as before.
   */
  generate(job: DraftJobInput, previous?: DraftRuleFailure[]): Promise<DraftProposal>;
}

let override: DraftAi | null = null;

/** Tests replace the AI half (no queue, no keys). */
export function setDraftAi(a: DraftAi | null): void {
  override = a;
}

/** Who is asking: the development queue stores it in the task so the answer is saved for the right organization and company. */
export interface DraftRequestContext {
  orgId: string;
  userId: string;
  companyId: string;
  companyDomain: string;
  icpVersion: number;
  runId: string | null;
  today: string;
  /** CR-015 phase D: set when the task is the follow-up note. The development queue stores it with the task (ids only, never text). */
  followUp?: { parentDraftId: string; outreachId: string };
}

const around = (generator: DraftGenerator): DraftAi => ({
  generate: (job, previous) => (isFollowUpJob(job) ? generateFollowUp(job as FollowUpJobInput, generator, previous) : generateDraft(job, generator, previous)),
});

/** A generator that never answers directly: it writes a task for Claude Code and reports "pending" (CR-004). */
function queueGenerator(ctx: DraftRequestContext, root: string): DraftGenerator {
  return {
    async propose(request) {
      const id = randomUUID();
      createTask(root, {
        id,
        org_id: ctx.orgId,
        user_id: ctx.userId,
        website: ctx.companyDomain,
        domain: ctx.companyDomain,
        warnings: [],
        ...buildDraftTaskFields(request),
        // The queue keeps only what it needs to finish the task: the answer is checked later against the facts read again from the database.
        input: { siteDomain: ctx.companyDomain, pages: [], today: ctx.today },
        draft: {
          company_id: ctx.companyId,
          icp_version: ctx.icpVersion,
          run_id: ctx.runId,
          ...(ctx.followUp ? { sequence: 2 as const, parent_draft_id: ctx.followUp.parentDraftId, outreach_id: ctx.followUp.outreachId } : {}),
        },
      });
      throw new AiTaskPending(id);
    },
  };
}

export function resolveDraftAi(ctx: DraftRequestContext, env: Record<string, string | undefined> = process.env): DraftAi {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";
  const notSetUp = new ApiError("AI_NOT_CONFIGURED", "Writing drafts is not set up on this server yet.");

  if (provider === "mock") {
    if (production || !generators.mock) throw notSetUp;
    return around(generators.mock());
  }
  if (provider === "claude-code") {
    if (production) throw notSetUp;
    try {
      return around(queueGenerator(ctx, queueRoot(env)));
    } catch (e) {
      if (e instanceof DevQueueDisabledError) throw notSetUp;
      throw e;
    }
  }
  if (provider === "anthropic" && env.ANTHROPIC_API_KEY && generators.anthropic) return around(generators.anthropic(env.ANTHROPIC_API_KEY));
  throw notSetUp;
}
