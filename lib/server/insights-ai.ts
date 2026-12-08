/**
 * The seam between the AI box backend and the AI half (CR-012 kickoff decision 9; a copy of the `resolveOffersAi` pattern in offers-ai.ts).
 * From environment variables it chooses who answers a question about the organisation's numbers.
 *
 * On this branch (ws/be/cr012-insights-api) no provider answers yet: every setting is AI_NOT_CONFIGURED (503), so nothing is counted
 * and nothing is asked. The AI half (prompt insights-v1, guard, rules answer) is joined on ws/be/cr012-insights-join:
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY: the question becomes a task in the local file queue (kind "insights").
 *  - AI_PROVIDER=mock         development and tests only.
 *    Both need STOOL_ALLOW_DEV_PROVIDERS=1 in a production build.
 *  - AI_PROVIDER=anthropic    stays off for the AI box until the owner approves paid use (P-23): AI_NOT_CONFIGURED.
 *
 * Everything around the answer (the daily count, the fact sheet, "Numbers used", the audit) is the same code in every mode (insights-service.ts).
 */
import type { FactId, FactSheet, InsightAction, InsightPreset, InsightProvider, InsightRejection, InsightSource, Role } from "@/lib/contracts";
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

export function resolveInsightsAi(ctx: InsightsRequestContext, env: Record<string, string | undefined> = process.env): InsightsAi {
  if (override) return override;
  // No provider until the join with the AI half (see the header). `ctx` and `env` are used there.
  void ctx;
  void env;
  throw notSetUp();
}
