/**
 * The seam between the AI box backend and the AI half (CR-012 kickoff decision 9; a copy of the `resolveOffersAi` pattern in offers-ai.ts).
 * From environment variables it chooses who answers a question about the organisation's numbers:
 *
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY: the question becomes a task in the local file queue (.dev-ai/, kind "insights") with the
 *                             fact sheet stored in it; Claude Code answers when the developer asks, and the answer is checked against that sheet.
 *  - AI_PROVIDER=mock         development and tests only: the deterministic answer of lib/ai/insights-mock.ts.
 *    Both are refused in a production build (AI_NOT_CONFIGURED) unless STOOL_ALLOW_DEV_PROVIDERS=1.
 *  - AI_PROVIDER=anthropic    stays off for the AI box until the owner approves paid use (P-23): AI_NOT_CONFIGURED.
 *  - anything else            AI_NOT_CONFIGURED (503). The box never makes up an answer when no AI is set up.
 *
 * Joined 2026-12-09 (ws/be/cr012-insights-join): `generateInsight`, `checkInsightReply` and `rulesInsightReply` of lib/ai are the real AI half.
 * The model's reply is checked by the guard, asked again once with the reason, and after a second rejection the code-written rules
 * answer is shown, labelled as such (`source: "rules"`). Everything around the answer (the daily count, the fact sheet, "Numbers used",
 * the audit) is the same code in every mode (insights-service.ts).
 */
import { randomUUID } from "node:crypto";
import { AiTaskPending } from "@/lib/ai/icp";
import { buildInsightsTaskFields, generateInsight, INSIGHTS_PROMPT_VERSION, type InsightsGenerator } from "@/lib/ai/insights";
import { checkInsightReply, INSIGHT_REJECTION_MESSAGES } from "@/lib/ai/insights-guard";
import { createMockInsightsGenerator, rulesInsightReply } from "@/lib/ai/insights-mock";
import type { FactId, FactSheet, InsightAction, InsightPreset, InsightProvider, InsightRejection, InsightSource, Role } from "@/lib/contracts";
import { createTask, DevQueueDisabledError, queueRoot, type InsightsTaskContext } from "./dev-ai-queue";
import { ApiError } from "./errors";

/** What the AI half gets for one question. */
export interface InsightsAiInput {
  /** The organisation's numbers with code-written labels: the only thing the answer may use. */
  sheet: FactSheet;
  /** The roles of the person asking: a next step they cannot take, or whose precondition fails on the sheet, is never suggested. */
  roles: readonly Role[];
  /** One of the three ready-made questions, or null for a question of the person's own. */
  preset: InsightPreset | null;
  /** The person's own question, or null. Passed to the AI only: never stored, logged or written to an audit row. */
  question: string | null;
}

/** A reply that passed the guard (`source: "ai"`), or the code-written rules answer after a second guard rejection (`source: "rules"`). */
export interface InsightsAiResult {
  reply: { answer: string; fact_ids: FactId[]; next_steps: InsightAction[] };
  source: InsightSource;
  /** The guard's reasons for the replies it rejected (at most 2). Codes only, never the reply. */
  rejections: InsightRejection[];
  prompt_version: string;
}

export interface InsightsAi {
  readonly provider: InsightProvider;
  /** Answers one question from the sheet. Throws AiTaskPending when the development queue took the task. */
  answer(input: InsightsAiInput): Promise<InsightsAiResult>;
}

/** Who is asking: the development queue stores it in the task so the answer is checked for the right organisation. */
export interface InsightsRequestContext {
  orgId: string;
  userId: string;
}

let override: InsightsAi | null = null;

/** Tests replace the AI half (no queue, no keys). */
export function setInsightsAi(a: InsightsAi | null): void {
  override = a;
}

export const notSetUp = (): ApiError => new ApiError("AI_NOT_CONFIGURED", "Answering questions about your numbers is not set up on this server yet.");

/** The code-written rules answer, labelled as such: shown after a second guard rejection. */
export function rulesResult(input: { sheet: FactSheet; roles: readonly Role[]; preset: InsightPreset | null }, rejections: InsightRejection[]): InsightsAiResult {
  return { reply: rulesInsightReply(input.sheet, input.roles, input.preset), source: "rules", rejections: rejections.slice(0, 2), prompt_version: INSIGHTS_PROMPT_VERSION };
}

/** The real AI half around any generator (mock or development queue): asking, the guard, the second ask and the rules answer are WS-AI's code. */
export function insightsAiAround(generator: InsightsGenerator, provider: InsightProvider): InsightsAi {
  return {
    provider,
    async answer(input) {
      const g = await generateInsight({ sheet: input.sheet, roles: input.roles, preset: input.preset, question: input.question }, generator);
      if (g.ok) return { reply: g.reply, source: "ai", rejections: g.rejections, prompt_version: INSIGHTS_PROMPT_VERSION };
      return rulesResult(input, g.rejections);
    },
  };
}

/** A generator that never answers directly: it writes a task for Claude Code, with the fact sheet stored in it, and reports "pending" (CR-004). */
function queueGenerator(ctx: InsightsRequestContext, root: string): InsightsGenerator {
  return {
    async propose(input) {
      const id = randomUUID();
      createTask(root, {
        id,
        org_id: ctx.orgId,
        user_id: ctx.userId,
        website: "",
        domain: "",
        warnings: [],
        pages_read: 0,
        ...buildInsightsTaskFields(input),
        // The queue keeps the sheet the question was asked on, so the answer is checked against the same numbers. The question itself is
        // only in the request text, which is removed once the task is answered (forgetTaskText).
        input: { siteDomain: "", pages: [], today: input.sheet.as_of.slice(0, 10) },
        insights: { sheet: input.sheet, roles: [...input.roles], preset: input.preset, own_question: input.question !== null, rejections: [] },
      });
      throw new AiTaskPending(id);
    },
  };
}

/** What a reply read back from the development queue leads to: one more try with the reason, or a result to show. */
export type QueuedInsightOutcome = { done: false; reason: InsightRejection; message: string } | { done: true; result: InsightsAiResult };

/**
 * Checks a reply Claude Code wrote for an "insights" task against the sheet STORED with the task (not today's numbers). The first rejected
 * reply goes back to the developer with the guard's reason; after a second rejection the rules answer is shown. `raw` is undefined when the
 * result file was not valid JSON (it counts as a NOT_JSON rejection). The reason is the code-written sentence only: nothing from the reply
 * (not even a stray number, which could come from a typed question) is written to the task or the queue's log.
 */
export function checkQueuedInsight(raw: unknown, task: InsightsTaskContext, promptVersion: string): QueuedInsightOutcome {
  const checked = raw === undefined ? ({ ok: false, reason: "NOT_JSON", message: INSIGHT_REJECTION_MESSAGES.NOT_JSON } as const) : checkInsightReply(raw, { sheet: task.sheet, roles: task.roles });
  if (checked.ok) return { done: true, result: { reply: checked.reply, source: "ai", rejections: task.rejections.slice(0, 2), prompt_version: promptVersion } };
  const rejections = [...task.rejections, checked.reason];
  if (rejections.length < 2) return { done: false, reason: checked.reason, message: INSIGHT_REJECTION_MESSAGES[checked.reason] };
  return { done: true, result: { ...rulesResult(task, rejections), prompt_version: promptVersion } };
}

export function resolveInsightsAi(ctx: InsightsRequestContext, env: Record<string, string | undefined> = process.env): InsightsAi {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";

  if (provider === "mock") {
    if (production) throw notSetUp();
    return insightsAiAround(createMockInsightsGenerator("safe"), "mock");
  }
  if (provider === "claude-code") {
    if (production) throw notSetUp();
    try {
      return insightsAiAround(queueGenerator(ctx, queueRoot(env)), "claude-code");
    } catch (e) {
      if (e instanceof DevQueueDisabledError) throw notSetUp();
      throw e;
    }
  }
  // "anthropic" and anything else: no answer is made up when no AI is set up. Paid API use for the AI box waits for the owner (P-23).
  throw notSetUp();
}
