/**
 * Portable run executor (Milestone 3, PRD v2.2 FR-RES, FR-CAP-4, FR-LOG-2, NFR-REL-2/3).
 *
 * `executeRun(runId, store, deps)` runs ONE queued research run: claim, gate re-check, robots.txt first, at most 10 pages
 * of the company's own site, run log, final status. It talks to the database only through `RunStorePort` and has no
 * `@/` imports and no Node or Deno APIs, so the same code runs in the Edge Function (Deno), the in-app development
 * runner (Node) and unit tests (fake store).
 *
 * Extraction is OFF by default (Milestone 3 behaviour): the pipeline runs with `skipExtraction` and a run that read pages ends
 * RESEARCHED with 0 findings. It is ON only when `deps.extractor` (one call per page: mock, Anthropic API) or `deps.batchExtractor`
 * (one call per run: the development queue) is given (Milestone 4). Then, after the pages are read:
 *   extract -> verify quotes in code (not on the page = AI_HYPOTHESIS) -> staleness -> conflicts -> injection flag
 *   -> store.saveFindings -> computeScore -> store.saveScore -> RESEARCHED (scored) | NO_EVIDENCE | NEEDS_RESOLUTION.
 * `saveFindings` and `saveScore` are called only when the store provides them; scoring needs `claimed.icp.input`.
 *
 * Outcome mapping (run status = company status unless noted):
 *   AC11  403/429/401, CAPTCHA, login wall   RESTRICTED, never retried, "blocks automated reading"
 *   AC12  robots.txt disallows               RESTRICTED, 0 pages
 *   AC13  redirect to another site           RESTRICTED, stopped at the redirect, the other site is never fetched
 *   AC14  site cannot be reached             UNREACHABLE (see `retryUnreachable`)
 *   AC33  cancel requested                   CANCELLED, pages already read are kept, `partial` true when any were read
 *   gate  suppressed, client, duplicate, hold  run CANCELLED, company keeps its blocking status, 0 pages
 *   temporary problem (unexpected error, or an unreachable site when `retryUnreachable`)  `requeueOrFail`, max 3 attempts
 *
 * Run-log lines hold codes, counts and `host/path` only. Never page text, query strings, error messages or secrets (FR-LOG-5).
 */
import type { CompanyStatus } from "../contracts/status";
import { MAX_RUN_ATTEMPTS, type ClaimedRun, type RunBlockedStatus, type RunLogInput, type RunStatus, type RunStorePort } from "../contracts/run";
import type { BatchExtractor, Extractor } from "../ai/client";
import type { Finding } from "../contracts/research";
import { ResearchFetchError, type PageFetcher } from "./fetch/firecrawl";
import { runResearchPipeline, type PipelineResult, type RunLogEntry } from "./pipeline";
import type { Clock } from "./rate-limit";
import type { FetchLike } from "./robots";
import { computeScore } from "./scoring";

export interface ExecuteRunDeps {
  /** Page fetcher: the Firecrawl wrapper (basic proxy) or the fixture-driven mock. The executor adds its own cancel check in front. */
  fetchPage: PageFetcher;
  /** Optional full-page fetcher (header and footer) for the contact details; see PipelineDeps.fetchFullPage. */
  fetchFullPage?: PageFetcher;
  /** Plain fetch for robots.txt. */
  fetchRobots: FetchLike;
  clock: Clock;
  /**
   * An unreachable site (every page failed) is a temporary problem: when true the run is requeued while attempts are left
   * and only the last attempt ends UNREACHABLE. Default false: UNREACHABLE is final at once (right for in-process runners
   * that do not loop; the Edge Function sets it to true because the queue redelivers the message).
   */
  retryUnreachable?: boolean;
  /** M4: one Claude call per page (mock or Anthropic API). Omit both extractors to keep extraction off (M3 behaviour). */
  extractor?: Extractor;
  /** M4 development queue: ONE request for all pages of the run (the run log shows `awaiting_ai` while it waits). Wins over `extractor`. */
  batchExtractor?: BatchExtractor;
  newId?: () => string;
}

export type ExecuteRunResult =
  | { kind: "not_claimed" }
  | { kind: "finished"; status: RunStatus; companyStatus: CompanyStatus; pagesFetched: number; partial: boolean }
  /** The run went back to QUEUED for another attempt; the queue message must stay so it is redelivered. */
  | { kind: "requeued" }
  /** Attempts used up: the run is FAILED with a plain message. The queue message can be deleted. */
  | { kind: "failed_final" };

/** Plain-English messages (NFR-REL-2). Short enough for the 300 character limit of RunSummary.message. */
export const RUN_MESSAGES = {
  researched: (pages: number) =>
    `Read ${pages} page${pages === 1 ? "" : "s"} from the company's website. Findings are not extracted yet: extraction is not enabled in this version.`,
  restrictedBlocked: "The website blocks automated reading (access denied, too many requests, a CAPTCHA or a login wall). Research stopped and was not retried.",
  restrictedRobots: "Blocked by robots.txt: the website asks automated readers to stay away, so no pages were read.",
  restrictedRedirect: "The website redirects to a different site. Research stopped at the redirect and nothing from the other site was read.",
  unreachable: "The website could not be reached, so no pages were read. You can try again later.",
  cancelled: (pages: number) =>
    pages > 0
      ? `Research was cancelled. The ${pages} page${pages === 1 ? "" : "s"} read before stopping ${pages === 1 ? "is" : "are"} kept.`
      : "Research was cancelled before any page was read.",
  blocked: (s: RunBlockedStatus) =>
    s === "SUPPRESSED"
      ? "Research was not run: this company is on the do-not-contact list. No pages were read."
      : s === "BLOCKED_EXISTING_CLIENT"
        ? "Research was not run: this company is an existing client. No pages were read."
        : s === "DUPLICATE"
          ? "Research was not run: this company is a duplicate of another company. No pages were read."
          : "Research was not run: this company is on hold. No pages were read.",
  nothingReadable: "The website had no readable pages among the ones checked, so there is nothing to research.",
  invalidInput: "Research could not start because the company details are not valid. Fix the company and try again.",
  temporary: "Research hit a temporary problem and will try again.",
  /** M4 messages. Each stays well under 300 characters (RunSummary.message). */
  scored: (facts: number, met: number, notMet: number, unknown: number) =>
    `Found ${facts} usable verified fact${facts === 1 ? "" : "s"} and scored the company: ${met} met, ${notMet} not met, ${unknown} unknown.`,
  noEvidence: (facts: number) =>
    `Not enough evidence: ${facts} usable verified fact${facts === 1 ? "" : "s"} found and at least 2 are needed, so the company was not scored and no draft can be written.`,
  needsResolution: "Two sources disagree about a fact that decides the score. A reviewer needs to pick the one that is right before this company is scored.",
  aiAnswerUnreadable: "The AI answer could not be read as the expected format, so nothing was saved. Run the research again.",
  aiUnavailable: "The AI step did not finish (no answer arrived in time). You can try again later.",
  injectionNote: " Instruction-like text was found on the website and was ignored.",
  findingsKept: (n: number) => `Research was cancelled. ${n} finding${n === 1 ? "" : "s"} from the pages already read ${n === 1 ? "is" : "are"} kept; the company was not scored.`,
  failedFinal: `Research failed after ${MAX_RUN_ATTEMPTS} attempts because of a temporary problem. Nothing was lost; you can try again later.`,
  unreachableFinal: `The website could not be reached after ${MAX_RUN_ATTEMPTS} attempts, so no pages were read. You can try again later.`,
} as const;

const BLOCKED: readonly string[] = ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"];

/** Plain wording for the "details.message" of a run-log line. Fixed strings only: nothing from a page or an error. */
const STEP_TEXT: Record<string, string> = {
  start: "Run started",
  blocked: "Stopped before reading: the company is not allowed to be researched",
  cancel_check: "Cancel requested: stopped before the next page",
  robots: "Checked robots.txt",
  page_choice: "Chose the pages to read",
  fetch: "Page read",
  scan: "Scanned the page for instruction-like text",
  extract: "Extraction",
  awaiting_ai: "Waiting for Claude Code to answer the extraction task (development only)",
  findings: "Findings saved",
  score: "Score computed",
  conflicts: "Compared findings across pages",
  finish: "Run ended",
};

/** Maps one pipeline log line to a run-log row. Never copies free text. */
export function toRunLogInput(e: RunLogEntry): RunLogInput {
  const details: Record<string, unknown> = { outcome: e.outcome };
  if (e.code) details.code = e.code;
  if (e.count !== undefined) details.count = e.count;
  // PRD event names (R4 SITE_INACCESSIBLE, R5 ROBOTS_DISALLOWED, DOMAIN_REDIRECT_BLOCKED, DOMAIN_UNRESOLVED) so the log is searchable by them.
  if (e.event) details.event_code = e.event;
  if (e.retries !== undefined) details.retries = e.retries;
  if (e.ms !== undefined) details.ms = e.ms;
  if (e.redirectHost) details.redirect_host = e.redirectHost;
  details.message = e.code === "EXTRACTION_NOT_ENABLED" ? "extraction is not enabled yet" : (STEP_TEXT[e.step] ?? e.step);
  const entry: RunLogInput = { event: e.step, details };
  // Full https://host/path without query or fragment (the pipeline builds it); older lines only carry host/path.
  const url = e.url ?? (e.page ? `https://${e.page}` : undefined);
  if (url) entry.url = url;
  if (e.httpStatus !== undefined) entry.http_status = e.httpStatus;
  if (e.step === "robots") {
    // Codes are the robots outcome: RULES (read and obeyed), NO_ROBOTS_FILE, BLOCKED, UNREACHABLE, INVALID, or ALL_PAGES_DISALLOWED.
    if (e.code === "ALL_PAGES_DISALLOWED") entry.robots_decision = "disallowed";
    else if (e.code === "RULES") entry.robots_decision = e.outcome === "ok" ? "allowed" : "disallowed";
    else entry.robots_decision = "unavailable";
  }
  if (e.step === "fetch" && e.code === "ROBOTS_DISALLOWED") entry.robots_decision = "disallowed";
  return entry;
}

const countPagesRead = (log: RunLogEntry[]): number => log.filter((e) => e.step === "fetch" && e.outcome === "ok").length;

export async function executeRun(runId: string, store: RunStorePort, deps: ExecuteRunDeps): Promise<ExecuteRunResult> {
  // 1. Claim. Null means cancelled, already taken or finished: nothing to do and nothing fetched.
  const claimed = await store.claimRun(runId);
  if (!claimed) return { kind: "not_claimed" };

  // Log writes keep their order and can never change the outcome of the run.
  let chain: Promise<void> = Promise.resolve();
  const log = (entry: RunLogInput): void => {
    chain = chain.then(() => store.appendLog(runId, entry)).catch(() => undefined);
  };
  const flush = (): Promise<void> => chain;

  try {
    return await runClaimed(runId, claimed, store, deps, log, flush);
  } catch {
    // Unexpected error (never logged with its message: it could carry provider or page text). Temporary: try again, then FAILED.
    log({ event: "finish", details: { outcome: "error", code: "UNEXPECTED_ERROR", message: STEP_TEXT.finish } });
    await flush();
    return requeue(runId, store, claimed.attempt);
  }
}

/** Temporary problem: the store requeues while attempts are left, else sets FAILED. The reason is the plain message for the last case. */
async function requeue(runId: string, store: RunStorePort, attempt: number): Promise<ExecuteRunResult> {
  const reason = attempt >= MAX_RUN_ATTEMPTS ? RUN_MESSAGES.failedFinal : RUN_MESSAGES.temporary;
  return (await store.requeueOrFail(runId, reason)) ? { kind: "requeued" } : { kind: "failed_final" };
}

async function runClaimed(
  runId: string,
  claimed: ClaimedRun,
  store: RunStorePort,
  deps: ExecuteRunDeps,
  log: (e: RunLogInput) => void,
  flush: () => Promise<void>,
): Promise<ExecuteRunResult> {
  const finish = async (status: RunStatus, companyStatus: CompanyStatus, pagesFetched: number, message: string, partial: boolean): Promise<ExecuteRunResult> => {
    await flush();
    await store.finishRun(runId, { status, pagesFetched, companyStatus, message, partial });
    return { kind: "finished", status, companyStatus, pagesFetched, partial };
  };

  // 2. Gate, right before any fetch (FR-RES-1, FR-SUP-3): the claim carries the result at claim time, the store re-reads it now.
  const block = (await store.currentBlock(runId)) ?? claimed.blocked;
  if (block) {
    log({ event: "blocked", details: { outcome: "stopped", code: block, message: STEP_TEXT.blocked } });
    return finish("CANCELLED", block, 0, RUN_MESSAGES.blocked(block), false);
  }

  // 3. Cancel check in front of EVERY page request, including the one inside the fetcher's retry (FR-CAP-4).
  const isCancelled = (): Promise<boolean> => store.isCancelRequested(runId);
  const guardedFetch: PageFetcher = async (url) => {
    if (await isCancelled()) throw new ResearchFetchError("CANCELLED", "Run cancelled", { url });
    return deps.fetchPage(url);
  };

  const guardedFullFetch: PageFetcher = async (url) => {
    if (await isCancelled()) throw new ResearchFetchError("CANCELLED", "Run cancelled", { url });
    return deps.fetchFullPage!(url);
  };

  // 4. The pipeline: robots.txt first, own domain, at most 10 pages, 1 request per second; extraction only when an extractor is given (M4).
  const extracting = Boolean(deps.extractor || deps.batchExtractor);
  const result: PipelineResult = await runResearchPipeline(
    {
      org_id: claimed.orgId,
      run_id: claimed.runId,
      company: claimed.company,
      icp: claimed.icp,
      limits: claimed.limits,
    },
    {
      fetchPage: guardedFetch,
      ...(deps.fetchFullPage ? { fetchFullPage: guardedFullFetch } : {}),
      fetchRobots: deps.fetchRobots,
      clock: deps.clock,
      isCancelled,
      logger: (e) => log(toRunLogInput(e)),
      ...(deps.batchExtractor ? { batchExtractor: deps.batchExtractor } : deps.extractor ? { extractor: deps.extractor } : {}),
      ...(deps.newId ? { newId: deps.newId } : {}),
    },
    { skipExtraction: !extracting },
  );

  const { output } = result;
  const pagesRead = countPagesRead(result.log);
  const pages = output.pages_fetched;
  const hasWarning = (code: string): boolean => output.warnings.some((w) => w.code === code);

  /** M4: save findings, score them with code, save the score, end RESEARCHED, NO_EVIDENCE or NEEDS_RESOLUTION. Logs hold counts only. */
  const finishExtracted = async (): Promise<ExecuteRunResult> => {
    const findings: Finding[] = output.findings;
    const injectionFlagged = hasWarning("INJECTION_TEXT_DETECTED");
    await store.saveFindings?.(runId, findings, injectionFlagged);
    log({ event: "findings", details: { outcome: "ok", count: findings.length, injection_flagged: injectionFlagged, message: STEP_TEXT.findings } });
    const staleCount = findings.filter((f) => f.label === "STALE").length;
    // PRD log event STALE_EVIDENCE (AC16): findings older than the freshness limit are kept visible but are not used.
    if (staleCount > 0) log({ event: "evidence", details: { outcome: "stopped", code: "STALE_EVIDENCE", count: staleCount, message: "Findings older than your freshness limit were set aside" } });

    const note = injectionFlagged ? RUN_MESSAGES.injectionNote : "";
    const icpInput = claimed.icp.input;
    if (!icpInput) {
      // No saved ICP rules to score against: keep the findings, say so plainly, and use the pipeline status.
      const status = output.status === "RESEARCHED" ? "RESEARCHED" : "NO_EVIDENCE";
      return finish(status, status, pages, `Found ${findings.length} finding${findings.length === 1 ? "" : "s"}; the company was not scored because the ICP rules were not available.${note}`.slice(0, 300), false);
    }
    const outcome = computeScore({
      company_id: claimed.company.id,
      icp_version: claimed.icp.version,
      icp: icpInput,
      company: { country: claimed.company.country.trim().slice(0, 2), employees: claimed.company.employees ?? null },
      findings,
      today: new Date(deps.clock.now()).toISOString().slice(0, 10),
    });
    await store.saveScore?.(runId, outcome);
    log({
      event: "score",
      details: {
        outcome: "ok",
        code: outcome.status,
        usable_facts: outcome.usable_facts,
        ...(outcome.score ? { met: outcome.score.summary.met, not_met: outcome.score.summary.not_met, unknown: outcome.score.summary.unknown } : {}),
        message: STEP_TEXT.score,
      },
    });
    if (outcome.status === "SCORED" && outcome.score) {
      const s = outcome.score.summary;
      return finish("RESEARCHED", "RESEARCHED", pages, `${RUN_MESSAGES.scored(outcome.usable_facts, s.met, s.not_met, s.unknown)}${note}`.slice(0, 300), false);
    }
    if (outcome.status === "NEEDS_RESOLUTION") return finish("NEEDS_RESOLUTION", "NEEDS_RESOLUTION", pages, RUN_MESSAGES.needsResolution, false);
    // PRD log event INSUFFICIENT_EVIDENCE (AC15, AC16): fewer than 2 usable verified facts, so no score and no draft.
    log({ event: "evidence", details: { outcome: "stopped", code: "INSUFFICIENT_EVIDENCE", usable_facts: outcome.usable_facts, message: "Fewer than 2 usable verified facts" } });
    const text = pagesRead === 0 ? RUN_MESSAGES.nothingReadable : RUN_MESSAGES.noEvidence(outcome.usable_facts);
    return finish("NO_EVIDENCE", "NO_EVIDENCE", pages, `${text}${note}`.slice(0, 300), false);
  };

  // 5. Outcome to statuses and plain messages.
  if (BLOCKED.includes(output.status)) {
    return finish("CANCELLED", output.status, 0, RUN_MESSAGES.blocked(output.status as RunBlockedStatus), false);
  }
  if (extracting) {
    if (output.status === "RESEARCHED" || output.status === "NO_EVIDENCE") return finishExtracted();
    if (output.status === "NEEDS_RESOLUTION") {
      // The model answer failed the schema (not a conflict): nothing is saved, a person looks at it.
      return finish("NEEDS_RESOLUTION", "NEEDS_RESOLUTION", pages, RUN_MESSAGES.aiAnswerUnreadable, false);
    }
    if (output.status === "CANCELLED" && output.findings.length > 0) {
      // What was found before the cancel is kept (AC33); it is not scored.
      await store.saveFindings?.(runId, output.findings, hasWarning("INJECTION_TEXT_DETECTED"));
      log({ event: "findings", details: { outcome: "ok", count: output.findings.length, injection_flagged: hasWarning("INJECTION_TEXT_DETECTED"), message: STEP_TEXT.findings } });
      return finish("CANCELLED", "CANCELLED", pages, RUN_MESSAGES.findingsKept(output.findings.length), true);
    }
  }
  switch (output.status) {
    case "RESEARCHED":
      return finish("RESEARCHED", "RESEARCHED", pages, RUN_MESSAGES.researched(pagesRead), false);
    case "RESTRICTED": {
      const message = hasWarning("ROBOTS_DISALLOWED")
        ? RUN_MESSAGES.restrictedRobots
        : hasWarning("DOMAIN_REDIRECT")
          ? RUN_MESSAGES.restrictedRedirect
          : RUN_MESSAGES.restrictedBlocked;
      return finish("RESTRICTED", "RESTRICTED", pages, message, false);
    }
    case "CANCELLED":
      return finish("CANCELLED", "CANCELLED", pages, RUN_MESSAGES.cancelled(pagesRead), pagesRead > 0);
    case "UNREACHABLE": {
      if (deps.retryUnreachable && claimed.attempt < MAX_RUN_ATTEMPTS) {
        await flush();
        return requeue(runId, store, claimed.attempt);
      }
      return finish("UNREACHABLE", "UNREACHABLE", pages, claimed.attempt >= MAX_RUN_ATTEMPTS && deps.retryUnreachable ? RUN_MESSAGES.unreachableFinal : RUN_MESSAGES.unreachable, false);
    }
    case "NO_EVIDENCE":
      // Extraction is skipped, so this only happens when no page had any readable content (all missing or empty).
      return finish("NO_EVIDENCE", "NO_EVIDENCE", pages, RUN_MESSAGES.nothingReadable, false);
    case "FAILED":
    case "NEEDS_RESOLUTION":
    default:
      if (result.retryable) {
        await flush();
        return requeue(runId, store, claimed.attempt);
      }
      // Not temporary (bad input). NO_EVIDENCE and NEEDS_RESOLUTION cannot happen while extraction is skipped; FAILED is the safe fallback.
      return finish("FAILED", "FAILED", pages, RUN_MESSAGES.invalidInput, false);
  }
}
