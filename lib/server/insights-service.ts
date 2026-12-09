/**
 * CR-012 AI box ("explore next") business operations: kickoff decisions 8 and 9, plan §4.5, AC69. Same shape as the offers flow: route
 * handlers stay thin, every function takes the SessionContext from the guard, the organisation id is never read from input. All roles.
 *
 * POST /api/insights/ask runs in this exact order:
 *   resolve the provider (503 AI_NOT_CONFIGURED, nothing counted) → count INSIGHTS_ASK_STARTED in the last 24 hours (429 at the limit;
 *   a refused question writes nothing) → audit INSIGHTS_ASK_STARTED → count again (429 when simultaneous questions went over) →
 *   build the fact sheet → generate and guard (the AI half, insights-ai.ts) → the server resolves `numbers_used` from the cited fact ids →
 *   audit INSIGHTS_ASK_ANSWERED or INSIGHTS_ASK_FAILED.
 * The question text is never stored: it goes to the AI half only, never into a table, an audit row, a log line or an error.
 */
import { AiTaskPending } from "@/lib/ai/icp";
import {
  DISCOVERY_RUNS_PER_DAY,
  INSIGHT_ASKS_PER_DAY,
  InsightAnswer,
  InsightAuditDetails,
  factValues,
  insightActionAllowed,
  type AskInsightInput,
  type AskInsightPending,
  type FactSheet,
  type InsightTaskStatus,
  type InsightUsage,
  type Role,
} from "@/lib/contracts";
import { buildFactSheet, icpFacts, resolveNumbersUsed, shortlistFacts } from "@/lib/domain/insights-facts";
import { currentSelectionSet, toOffer } from "@/lib/domain/offers";
import { usagePeriod } from "@/lib/domain/run";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { forgetTaskText, logEvent, queueRoot, readResult, readTask, rejectResult, updateTask } from "./dev-ai-queue";
import { ApiError, notFound } from "./errors";
import { checkQueuedInsight, resolveInsightsAi, type InsightsAiResult } from "./insights-ai";
import { requireSelectedOffer } from "./offers-service";
import type { Store } from "./store";

const DAY_MS = 24 * 60 * 60 * 1000;
const STARTED = "INSIGHTS_ASK_STARTED";
const WAITING = "Waiting for the AI. In development, ask Claude Code to process the pending AI tasks.";

/** Questions used, as the box shows them: never above the limit. */
const usage = (used: number): InsightUsage => ({ asks_used: Math.min(Math.max(0, used), INSIGHT_ASKS_PER_DAY), asks_limit: INSIGHT_ASKS_PER_DAY });

/** Audit details go through the strict contract, so a row can never hold the question or the reply. */
const details = (d: InsightAuditDetails): Record<string, unknown> => InsightAuditDetails.parse(d);

/** GET /api/insights/ask (all roles): the organisation's questions in the last 24 hours, shown before the first question (P-45). */
export async function getInsightUsage(ctx: SessionContext): Promise<InsightUsage> {
  const { store } = await getDeps();
  return usage(await store.countAuditEvents(ctx.org.id, STARTED, new Date(Date.now() - DAY_MS).toISOString()));
}

/** The selected offer of the current complete ICP version, as company search sees it, or null (the gate would refuse). */
async function currentSelection(ctx: SessionContext): Promise<{ icp_version: number; offer_id: string } | null> {
  try {
    const c = await requireSelectedOffer(ctx);
    return { icp_version: c.icp_version, offer_id: c.offer.id };
  } catch (e) {
    if (e instanceof ApiError && e.code === "CONFLICT") return null;
    throw e;
  }
}

/** Offers selected for this ICP version that still exist (a regenerate can replace a selected offer). */
async function offersSelected(store: Store, orgId: string, version: number | null): Promise<number> {
  if (version === null) return 0;
  let n = 0;
  for (const s of currentSelectionSet(await store.listSelections(orgId, version), version)) {
    const row = await store.getOffer(orgId, s.offer_id);
    if (row && row.icp_version === version && toOffer(row)) n += 1;
  }
  return n;
}

/** The fact sheet of the caller's organisation (numbers and code-written labels only). Reads, never writes. */
export async function buildInsightSheet(ctx: SessionContext, store: Store): Promise<FactSheet> {
  const orgId = ctx.org.id;
  const now = Date.now();
  const ago = (ms: number): string => new Date(now - ms).toISOString();
  const [counts, caps, researchUsed, icpRows, searchesUsed, latest] = await Promise.all([
    store.insightCounts(orgId, { since7d: ago(7 * DAY_MS), since30d: ago(30 * DAY_MS) }),
    store.getOrgCaps(orgId),
    store.getUsage(orgId, usagePeriod(new Date(now)), "research_runs"),
    store.listIcpVersions(orgId),
    store.countAuditEvents(orgId, "DISCOVERY_RUN_STARTED", ago(DAY_MS)), // the same count as the Discover page and its daily limit
    store.getLatestDiscoveryRun(orgId),
  ]);
  const icp = icpFacts(icpRows);
  const shortlist = shortlistFacts(latest, latest ? await store.listCandidates(orgId, latest.id) : [], latest ? await currentSelection(ctx) : null);
  return buildFactSheet(
    {
      companiesByStatus: counts.companiesByStatus,
      companiesAdded7d: counts.companiesAdded7d,
      companiesAdded30d: counts.companiesAdded30d,
      researchRunning: counts.researchRunning,
      researchFinished30d: counts.researchFinished30d,
      researchFailed30d: counts.researchFailed30d,
      researchRetryable: counts.researchRetryable,
      researchUsedThisMonth: researchUsed,
      researchLimitPerMonth: caps.research_runs_per_month,
      holdsOpen: counts.holdsOpen,
      importsCompleted30d: counts.importsCompleted30d,
      icpComplete: icp.complete,
      icpConfidence: icp.confidence,
      offersSelected: await offersSelected(store, orgId, icp.version),
      searchesUsed24h: searchesUsed,
      searchesLimit24h: DISCOVERY_RUNS_PER_DAY,
      shortlistSizeLatest: shortlist.size,
      shortlistWaiting: shortlist.waiting,
    },
    new Date(now).toISOString(),
  );
}

/**
 * The answer the box shows. `numbers_used` comes from the sheet, never from the model's text. Defence in depth: the guard already
 * rejected unknown facts and steps the person cannot take; a reply that still breaks either rule throws and is never shown.
 */
function toAnswer(r: InsightsAiResult, sheet: FactSheet, roles: readonly Role[], provider: InsightAnswer["provider"], used: number): InsightAnswer {
  const values = factValues(sheet);
  if (r.reply.next_steps.some((a) => !insightActionAllowed(a, values, roles))) throw new Error("A next step is not allowed for this person on this sheet");
  return InsightAnswer.parse({
    answer: r.reply.answer,
    numbers_used: resolveNumbersUsed(sheet, r.reply.fact_ids),
    next_steps: [...new Set(r.reply.next_steps)],
    source: r.source,
    provider,
    prompt_version: r.prompt_version,
    as_of: sheet.as_of,
    ...usage(used),
  });
}

export type AskInsightOutcome = InsightAnswer | AskInsightPending;

/**
 * POST /api/insights/ask (all roles). 200 with the answer, or 202 "waiting_for_ai" when the development queue took the question (CR-004).
 * 503 when no AI is set up, 429 above INSIGHT_ASKS_PER_DAY questions per organisation in 24 hours (counted before the AI is asked).
 */
export async function askInsight(ctx: SessionContext, input: AskInsightInput): Promise<AskInsightOutcome> {
  const { store } = await getDeps();
  const ai = resolveInsightsAi({ orgId: ctx.org.id, userId: ctx.user.id }); // 503 before anything is counted or written
  const asked = { preset: input.preset ?? null, own_question: input.question !== undefined };

  // Cost guard: reserved BEFORE the AI is asked, as the ICP website reads do. The event is written first and counted afterwards, so
  // simultaneous questions and still-pending development tasks all count, and at most the allowed number get through.
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const limited = (): ApiError => new ApiError("RATE_LIMITED", `Your organization has asked ${INSIGHT_ASKS_PER_DAY} questions in the last 24 hours, the most allowed. Please try again later.`);
  if ((await store.countAuditEvents(ctx.org.id, STARTED, since)) >= INSIGHT_ASKS_PER_DAY) throw limited(); // refused: nothing is written
  await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: STARTED, details: details(asked) });
  const used = await store.countAuditEvents(ctx.org.id, STARTED, since);
  if (used > INSIGHT_ASKS_PER_DAY) throw limited();

  try {
    const sheet = await buildInsightSheet(ctx, store);
    const result = await ai.answer({ sheet, roles: ctx.roles, preset: asked.preset, question: input.question ?? null });
    const answer = toAnswer(result, sheet, ctx.roles, ai.provider, used);
    await store.audit({
      orgId: ctx.org.id,
      actor: ctx.user.id,
      action: "INSIGHTS_ASK_ANSWERED",
      details: details({ ...asked, provider: ai.provider, source: result.source, ...(result.rejections.length > 0 ? { rejections: result.rejections.slice(0, 2) } : {}) }),
    });
    return answer;
  } catch (e) {
    // Development queue: the task exists and the answer comes later (GET /api/insights/ask/[taskId]). The question is already counted.
    if (e instanceof AiTaskPending) return { status: "waiting_for_ai", task_id: e.taskId, message: WAITING, ...usage(used) };
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "INSIGHTS_ASK_FAILED", details: details({ ...asked, provider: ai.provider }) });
    if (e instanceof ApiError) throw e;
    throw new ApiError("INTERNAL", "We could not get an answer. Please try again.");
  }
}

const finalizing = new Set<string>();

/** The text a finished AI box task keeps instead of its request (the question is not kept after the answer). */
const REMOVED = "Removed after the answer: StoolGTM does not keep the question or the request text of the AI box.";

/**
 * GET /api/insights/ask/[taskId] (all roles, development queue only). Checks whether Claude Code has written the answer; if so, checks it
 * with the SAME guard as every other provider, against the fact sheet STORED with the task: the first rejected answer goes back to the
 * developer with the reason, a second one shows the rules answer. Then the task's request text (with the question) is removed and the
 * answer is audited. Another organisation's task is 404 (NFR-SEC-2), as is any id in production (no queue there).
 */
export async function getInsightTask(ctx: SessionContext, taskId: string): Promise<InsightTaskStatus> {
  const { store } = await getDeps();
  let root: string;
  try {
    root = queueRoot();
  } catch {
    throw notFound(); // the queue does not exist in production
  }
  const task = readTask(root, taskId);
  if (!task || task.kind !== "insights" || !task.insights) throw notFound();
  if (task.org_id !== ctx.org.id) {
    await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "ai_task", targetId: taskId });
    throw notFound();
  }
  const asked = { preset: task.insights.preset, own_question: task.insights.own_question };
  const used = await store.countAuditEvents(ctx.org.id, STARTED, new Date(Date.now() - DAY_MS).toISOString());
  const pending = (): InsightTaskStatus => {
    const fresh = readTask(root, task.id) ?? task; // re-read: a rejected answer has just updated the task
    return { status: "waiting_for_ai", task_id: task.id, message: WAITING, ...usage(used), ...(fresh.last_error ? { last_error: fresh.last_error } : {}) };
  };

  if (task.status === "failed" && task.failure) return { status: "failed", error: task.failure };
  if (task.status === "done" && task.insights_finalized) {
    const f = task.insights_finalized;
    const result: InsightsAiResult = { reply: f.reply, source: f.source, rejections: f.rejections, prompt_version: task.prompt_version };
    return { status: "done", ...toAnswer(result, task.insights.sheet, task.insights.roles, "claude-code", used) };
  }

  let raw: unknown;
  try {
    raw = readResult(root, task.id);
  } catch {
    raw = undefined; // not valid JSON: counts as a NOT_JSON rejection
  }
  if (raw === null) return pending();
  if (finalizing.has(task.id)) return pending();
  finalizing.add(task.id);
  try {
    const outcome = checkQueuedInsight(raw, task.insights, task.prompt_version);
    if (!outcome.done) {
      updateTask(root, task.id, { insights: { ...task.insights, rejections: [...task.insights.rejections, outcome.reason] } });
      rejectResult(root, task.id, outcome.message);
      return pending();
    }
    const { result } = outcome;
    let answer: InsightAnswer;
    try {
      answer = toAnswer(result, task.insights.sheet, task.insights.roles, "claude-code", used);
    } catch {
      const failure = { code: "INTERNAL", message: "We could not get an answer. Please try again." };
      updateTask(root, task.id, { status: "failed", failure });
      forgetTaskText(root, task.id, REMOVED);
      await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "INSIGHTS_ASK_FAILED", details: details({ ...asked, provider: "claude-code" }) });
      return { status: "failed", error: failure };
    }
    updateTask(root, task.id, { status: "done", insights_finalized: { reply: result.reply, source: result.source, rejections: result.rejections, at: new Date().toISOString() } });
    forgetTaskText(root, task.id, REMOVED);
    await store.audit({
      orgId: ctx.org.id,
      actor: ctx.user.id,
      action: "INSIGHTS_ASK_ANSWERED",
      details: details({ ...asked, provider: "claude-code", source: result.source, ...(result.rejections.length > 0 ? { rejections: result.rejections.slice(0, 2) } : {}) }),
    });
    logEvent(root, { event: "task_finalized", task: task.id, kind: "insights", source: result.source, rejections: result.rejections.length });
    return { status: "done", ...answer };
  } finally {
    finalizing.delete(task.id);
  }
}
