/**
 * CR-012 AI box ("explore next"): kickoff decisions 8 and 9, G4-4, AC69. Owner: coordinator.
 * Relative imports only, so `lib/ai` can use this file too.
 *
 *   GET  /api/insights/ask            -               -> InsightUsage (questions used, shown before asking; owner 2026-12-08)  all roles
 *   POST /api/insights/ask            AskInsightInput -> InsightAnswer (200) | AskInsightPending (202, development queue)   all roles
 *   GET  /api/insights/ask/[taskId]   -               -> InsightTaskStatus                                                all roles
 *
 * The server builds a fact sheet of the organisation's own numbers, with labels written by code (no company names, notes,
 * emails or page text, so nothing can be injected). The model gets no tools and no web search and returns InsightModelReply.
 * A code guard checks the reply; the server, not the model, fills in `numbers_used` from the cited fact ids. After a second
 * guard rejection the box shows the code-written rules answer, labelled as such (`source: "rules"`).
 * Order: resolve the provider (503 AI_NOT_CONFIGURED) → count INSIGHTS_ASK_STARTED in the last 24 hours (429 RATE_LIMITED at
 * INSIGHT_ASKS_PER_DAY, nothing written) → audit INSIGHTS_ASK_STARTED → count again (429 when simultaneous asks went over; the same
 * pattern as the ICP website reads) → build the sheet → generate → guard → resolve numbers → audit answered or failed.
 * The question text is never stored: not in a table, not in an audit row, not in a task file after the answer.
 */
import { z } from "zod";
import { Role } from "./status";

/** Questions per organisation in the last 24 hours (owner's choice, plan §4.5). */
export const INSIGHT_ASKS_PER_DAY = 20;
/** Longest free question (G2 choice S1). */
export const INSIGHT_QUESTION_MAX = 300;
/** Longest answer the box shows. */
export const INSIGHT_ANSWER_MAX = 600;
/** Most next steps in one answer. */
export const INSIGHT_STEPS_MAX = 3;
/** Most facts one answer may cite. */
export const INSIGHT_FACTS_CITED_MAX = 8;
/** The prompt version stored with every answer. */
export const INSIGHTS_PROMPT_VERSION = "insights-v1";

/** Audit actions of the AI box. Details hold no question text (InsightAuditDetails). */
export const INSIGHTS_AUDIT_ACTIONS = ["INSIGHTS_ASK_STARTED", "INSIGHTS_ASK_ANSWERED", "INSIGHTS_ASK_FAILED"] as const;

/** The three ready-made questions: "What should I do next?", "What changed?", "Where is work stuck?". */
export const InsightPreset = z.enum(["WHAT_NEXT", "WHAT_CHANGED", "WHERE_STUCK"]);
export type InsightPreset = z.infer<typeof InsightPreset>;

/** POST /api/insights/ask: one of the three presets, or a question of the person's own (never both). */
export const AskInsightInput = z
  .object({
    preset: InsightPreset.optional(),
    question: z.string().trim().min(1, "Type a question").max(INSIGHT_QUESTION_MAX, `Keep the question to ${INSIGHT_QUESTION_MAX} characters`).optional(),
  })
  .strict()
  .refine((i) => (i.preset === undefined) !== (i.question === undefined), { message: "Choose one of the three questions or type your own", path: ["question"] });
export type AskInsightInput = z.infer<typeof AskInsightInput>;

/**
 * Every fact on the sheet, always all of them. `companies_<status>` is the number of companies with that status today.
 * Time windows: `_7d` / `_30d` = the last 7 / 30 days, `_24h` = the last 24 hours, `_this_month` = the research cap's month.
 * `research_retryable`: research runs that failed and can still be tried again (fewer than MAX_RUN_ATTEMPTS attempts).
 * `offers_selected`: offers selected for the current complete ICP version (0 to 2), the ones a company search can use.
 */
export const FACT_IDS = [
  "companies_total",
  "companies_imported",
  "companies_queued",
  "companies_researching",
  "companies_researched",
  "companies_no_evidence",
  "companies_restricted",
  "companies_unreachable",
  "companies_needs_resolution",
  "companies_on_hold",
  "companies_suppressed",
  "companies_blocked_existing_client",
  "companies_duplicate",
  "companies_cancelled",
  "companies_failed",
  "companies_cap_reached",
  "companies_added_7d",
  "companies_added_30d",
  "research_running",
  "research_finished_30d",
  "research_failed_30d",
  "research_retryable",
  "research_used_this_month",
  "research_limit_per_month",
  "holds_open",
  "imports_completed_30d",
  "icp_complete",
  "icp_confidence",
  "offers_selected",
  "searches_used_24h",
  "searches_limit_24h",
  "shortlist_size_latest",
  "shortlist_waiting",
] as const;
export const FactId = z.enum(FACT_IDS);
export type FactId = z.infer<typeof FactId>;

/** What a fact counts. `score` is out of 100 (ICP confidence); `yes_no` facts hold true or false. */
export const FactUnit = z.enum(["companies", "research_runs", "holds", "imports", "searches", "offers", "score", "yes_no"]);
export type FactUnit = z.infer<typeof FactUnit>;

/** A path inside the app ("/companies?status=FAILED"): one leading slash, no scheme, no "//" or backslash, no spaces. */
const AppPath = z.string().max(200).regex(/^\/(?![/\\])[^\s\\]*$/, "Must be a path inside the app");

export const InsightFact = z
  .object({
    id: FactId,
    /** Written by code, never by the model ("Companies whose research failed"). */
    label: z.string().min(1).max(80),
    /** A whole number of at least 0, true or false for `yes_no`, or null when not known (no ICP review yet, no search yet). */
    value: z.union([z.number().int().min(0), z.boolean()]).nullable(),
    unit: FactUnit,
    /** Where the "Numbers used" list links to (the filtered page), when there is one. */
    href: AppPath.optional(),
  })
  .refine((f) => f.value === null || (f.unit === "yes_no") === (typeof f.value === "boolean"), { message: "yes_no facts hold true or false; other facts hold numbers", path: ["value"] });
export type InsightFact = z.infer<typeof InsightFact>;

/** The sheet the model answers from: every fact exactly once. Stored with a development-queue task so the answer is checked against the same numbers. */
export const FactSheet = z
  .object({
    as_of: z.iso.datetime({ offset: true }),
    facts: z.array(InsightFact).length(FACT_IDS.length),
  })
  .refine((s) => new Set(s.facts.map((f) => f.id)).size === FACT_IDS.length, { message: "Every fact must appear exactly once", path: ["facts"] });
export type FactSheet = z.infer<typeof FactSheet>;

export type FactValues = Record<FactId, InsightFact["value"]>;

/** The sheet as id → value, for the action rules and the guard. */
export function factValues(sheet: FactSheet): FactValues {
  return Object.fromEntries(sheet.facts.map((f) => [f.id, f.value])) as FactValues;
}

/** Real product steps only (decision 8). The UI turns each into words and a link. */
export const InsightAction = z.enum([
  "START_RESEARCH",
  "RETRY_FAILED_RESEARCH",
  "REVIEW_CONFLICTS",
  "REVIEW_HOLDS",
  "IMPORT_COMPANIES",
  "FIND_COMPANIES",
  "CONFIRM_SHORTLIST",
  "COMPLETE_ICP",
  "CHOOSE_OFFER",
  "REVIEW_RESEARCHED",
]);
export type InsightAction = z.infer<typeof InsightAction>;

const n = (v: InsightFact["value"] | undefined): number => (typeof v === "number" ? v : 0);
const yes = (v: InsightFact["value"] | undefined): boolean => v === true;
const researchLeft = (f: FactValues): boolean => n(f.research_used_this_month) < n(f.research_limit_per_month);

/**
 * Who may take each step (the same roles as its API route) and when it makes sense (its precondition, from the sheet).
 * The guard rejects a step whose rule fails for the person asking, so the box never suggests something they cannot do.
 */
export const INSIGHT_ACTION_RULES: Record<InsightAction, { roles: readonly Role[]; when: (f: FactValues) => boolean }> = {
  START_RESEARCH: { roles: ["admin", "researcher"], when: (f) => yes(f.icp_complete) && n(f.companies_imported) > 0 && researchLeft(f) },
  RETRY_FAILED_RESEARCH: { roles: ["admin", "researcher"], when: (f) => n(f.research_retryable) > 0 },
  REVIEW_CONFLICTS: { roles: ["admin", "reviewer"], when: (f) => n(f.companies_needs_resolution) > 0 },
  REVIEW_HOLDS: { roles: ["admin", "reviewer"], when: (f) => n(f.holds_open) > 0 },
  IMPORT_COMPANIES: { roles: ["admin", "researcher"], when: () => true },
  FIND_COMPANIES: { roles: ["admin"], when: (f) => yes(f.icp_complete) && n(f.offers_selected) > 0 && n(f.searches_used_24h) < n(f.searches_limit_24h) },
  CONFIRM_SHORTLIST: { roles: ["admin"], when: (f) => yes(f.shortlist_waiting) },
  COMPLETE_ICP: { roles: ["admin"], when: (f) => !yes(f.icp_complete) },
  CHOOSE_OFFER: { roles: ["admin"], when: (f) => yes(f.icp_complete) && n(f.offers_selected) === 0 },
  REVIEW_RESEARCHED: { roles: ["admin", "researcher", "reviewer"], when: (f) => n(f.companies_researched) > 0 },
};

/** True when the person (any of their roles) may take the step and its precondition holds on this sheet. */
export function insightActionAllowed(action: InsightAction, facts: FactValues, roles: readonly Role[]): boolean {
  const rule = INSIGHT_ACTION_RULES[action];
  return roles.some((r) => rule.roles.includes(r)) && rule.when(facts);
}

/**
 * What the model must return: JSON only, nothing else. Ids and steps stay plain strings here so the guard can name the
 * exact problem (UNKNOWN_FACT, UNKNOWN_ACTION); the answer length is the guard's TOO_LONG check, with a hard stop here.
 */
export const InsightModelReply = z
  .object({
    answer: z.string().min(1).max(4000),
    fact_ids: z.array(z.string().min(1).max(60)).max(20),
    next_steps: z.array(z.string().min(1).max(60)).max(10),
  })
  .strict();
export type InsightModelReply = z.infer<typeof InsightModelReply>;

/** Why the guard rejected a reply (one test per code, AC69). Stored in the audit details; the reply itself is not. */
export const InsightRejection = z.enum([
  "NOT_JSON",
  "BAD_SHAPE",
  "TOO_LONG",
  "UNKNOWN_FACT",
  "UNCITED_NUMBER",
  "UNKNOWN_ACTION",
  "ACTION_NOT_ALLOWED",
  "CAPABILITY_CLAIM",
  "LINK_OR_MARKUP",
]);
export type InsightRejection = z.infer<typeof InsightRejection>;

/** Where the answer came from: the AI, or the code-written rules answer shown after a second guard rejection (labelled in the box). */
export const InsightSource = z.enum(["ai", "rules"]);
export type InsightSource = z.infer<typeof InsightSource>;

/** The provider that was asked, as in `AI_PROVIDER` (the same names as the ICP and offers steps). */
export const InsightProvider = z.enum(["mock", "claude-code", "anthropic"]);
export type InsightProvider = z.infer<typeof InsightProvider>;

/** How many of the organisation's questions were used in the last 24 hours (Home choice Q1: shown before asking and under every answer). */
export const InsightUsage = z.object({
  asks_used: z.number().int().min(0),
  asks_limit: z.literal(INSIGHT_ASKS_PER_DAY),
});
export type InsightUsage = z.infer<typeof InsightUsage>;

export const InsightAnswer = InsightUsage.extend({
  answer: z.string().min(1).max(INSIGHT_ANSWER_MAX),
  /** Filled in by the server from the cited fact ids, so every number shown comes from the sheet. */
  numbers_used: z.array(InsightFact).max(INSIGHT_FACTS_CITED_MAX),
  next_steps: z
    .array(InsightAction)
    .max(INSIGHT_STEPS_MAX)
    .refine((xs) => new Set(xs).size === xs.length, "A step may appear only once"),
  source: InsightSource,
  provider: InsightProvider,
  prompt_version: z.string().min(1).max(40),
  /** When the fact sheet was built. */
  as_of: z.iso.datetime({ offset: true }),
});
export type InsightAnswer = z.infer<typeof InsightAnswer>;

/** 202 in development, when the AI step waits in the Claude Code queue (same pattern as the ICP and offers steps). */
export const AskInsightPending = InsightUsage.extend({ status: z.literal("waiting_for_ai"), task_id: z.string().uuid(), message: z.string() });
export type AskInsightPending = z.infer<typeof AskInsightPending>;

/** GET /api/insights/ask/[taskId] */
export const InsightTaskStatus = z.union([
  AskInsightPending.extend({ last_error: z.string().optional() }),
  InsightAnswer.extend({ status: z.literal("done") }),
  z.object({ status: z.literal("failed"), error: z.object({ code: z.string(), message: z.string() }) }),
]);
export type InsightTaskStatus = z.infer<typeof InsightTaskStatus>;

/** The only details an AI box audit row may hold: never the question text or the reply. */
export const InsightAuditDetails = z
  .object({
    preset: InsightPreset.nullable(),
    /** True when the person typed their own question (its text is not kept). */
    own_question: z.boolean(),
    provider: InsightProvider.optional(),
    source: InsightSource.optional(),
    /** The guard's reasons, one per rejected reply. */
    rejections: z.array(InsightRejection).max(2).optional(),
  })
  .strict();
export type InsightAuditDetails = z.infer<typeof InsightAuditDetails>;
