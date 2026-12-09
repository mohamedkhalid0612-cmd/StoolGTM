/**
 * The seam between the backend and the portable executor `executeRun` (lib/research/run-executor.ts, written in parallel by WS-AI).
 *
 * Joined to the real executor by the coordinator when both PRs were merged. Nothing else in the backend knows about the executor.
 *
 * Page readers (`resolveRunDeps`): AI_PROVIDER=mock uses the fixture sites and the instant clock (offline, no real traffic);
 * otherwise real Firecrawl (basic proxy, own wrapper) when FIRECRAWL_API_KEY is set.
 */
import type { RunStorePort } from "@/lib/contracts";
import { createAnthropicExtractor, type BatchExtractor, type Extractor } from "@/lib/ai/client";
import { createFileExtractionQueue } from "@/lib/ai/dev-queue-fs";
import { createQueueBatchExtractor } from "@/lib/ai/queue-extractor";
import { createMockExtractor, FIXTURE_PROPOSALS } from "@/lib/ai/mock";
import { createFirecrawlFetcher, type PageFetcher } from "@/lib/research/fetch/firecrawl";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { withScrapePacing } from "@/lib/research/fetch/pacer";
import { systemClock, type Clock } from "@/lib/research/rate-limit";
import type { FetchLike } from "@/lib/research/robots";
import { executeRun as realExecuteRun } from "@/lib/research/run-executor";
import { ApiError } from "./errors";
import { sharedFirecrawlPacer } from "./firecrawl-pacer";
import { withMentions } from "./mentions-step";

/** What the executor needs besides the store: the page reader, the robots reader and the clock (and, from M4, an extractor). */
export interface ExecuteRunDeps {
  fetchPage: PageFetcher;
  fetchFullPage?: PageFetcher;
  fetchRobots: FetchLike;
  clock: Clock;
  /**
   * M4: the page extractor chosen by AI_PROVIDER. Absent means "no extraction" (the M3 behaviour): the executor only enables extraction when
   * it is given one (WS-AI, `lib/research/run-executor.ts`), so adding it here changes nothing until both PRs are merged.
   */
  extractor?: Extractor;
  /** M4 development queue (`AI_PROVIDER=claude-code`): ONE task for all pages of a run, answered by Claude Code. Wins over `extractor`. */
  batchExtractor?: BatchExtractor;
}

export type ExtractorFactory = (env: Record<string, string | undefined>) => Extractor | null;

/**
 * Extractor per AI_PROVIDER, behind one interface:
 *  - `mock`: the fixture extractor (offline, free), development and live-test servers only;
 *  - `claude-code`: the queue-backed extractor of WS-AI (one task per run, answered by Claude Code in development). Registered with
 *    `registerExtractorFactory("claude-code", ...)` once WS-AI's piece exists; until then there is none;
 *  - `anthropic`: the paid API extractor (`createAnthropicExtractor`); needs ANTHROPIC_API_KEY. Built and tested with fakes only.
 * Anything else, or a provider without its piece or key, gives no extractor: no extraction, as in M3.
 */
const extractorFactories: Record<string, ExtractorFactory | undefined> = {
  mock: () => createMockExtractor(FIXTURE_PROPOSALS),
  anthropic: (env) => (env.ANTHROPIC_API_KEY ? createAnthropicExtractor({ apiKey: env.ANTHROPIC_API_KEY }) : null),
  "claude-code": undefined,
};

/** The coordinator (or a test) plugs a provider's extractor in. Pass null to remove it. */
export function registerExtractorFactory(provider: string, factory: ExtractorFactory | null): void {
  extractorFactories[provider] = factory ?? undefined;
}

export function resolveExtractor(env: Record<string, string | undefined> = process.env): Extractor | null {
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  if (provider === "mock" && env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1") return null; // same switch as the mock page readers
  return extractorFactories[provider]?.(env) ?? null;
}

/**
 * The development queue extractor (CR-004): only for `AI_PROVIDER=claude-code` in development, or in a live-test server that sets
 * STOOL_ALLOW_DEV_PROVIDERS=1. A plain production build never gets it (the queue refuses production).
 */
export function resolveBatchExtractor(env: Record<string, string | undefined> = process.env): BatchExtractor | null {
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  if (provider !== "claude-code") return null;
  const allowed = env.NODE_ENV !== "production" || env.STOOL_ALLOW_DEV_PROVIDERS === "1";
  if (!allowed) return null;
  return createQueueBatchExtractor(createFileExtractionQueue({ ...env, NODE_ENV: "development" }));
}

export type ExecuteRun = (runId: string, store: RunStorePort, deps: ExecuteRunDeps) => Promise<void>;

/** The real portable executor (lib/research/run-executor.ts, WS-AI), used in development by the in-process dispatcher (joined by the coordinator at the M3 merge). */
export const defaultExecuteRun: ExecuteRun = async (runId, store, deps) => {
  // CR-008: the public-mentions step runs just before the run is finished (see mentions-step.ts); the portable executor is unchanged.
  const wired = withMentions(store, deps);
  await realExecuteRun(runId, wired.store, wired.deps);
};

let executeOverride: ExecuteRun | null = null;

/** Tests (and the coordinator's wiring) replace the executor. */
export function setExecuteRun(fn: ExecuteRun | null): void {
  executeOverride = fn;
}
export const getExecuteRun = (): ExecuteRun => executeOverride ?? defaultExecuteRun;

const instantClock: Clock = { now: () => Date.now(), sleep: async () => {} };

let depsOverride: ExecuteRunDeps | null = null;
export function setRunDeps(d: ExecuteRunDeps | null): void {
  depsOverride = d;
}

export function resolveRunDeps(env: Record<string, string | undefined> = process.env): ExecuteRunDeps {
  if (depsOverride) return depsOverride;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  // Mock readers are for development and for live-test servers that set STOOL_ALLOW_DEV_PROVIDERS=1 explicitly; never for a plain production build.
  if (provider === "mock" && (env.NODE_ENV !== "production" || env.STOOL_ALLOW_DEV_PROVIDERS === "1")) {
    // MOCK_RUN_SLEEP_MS slows the mock clock (real waiting, capped per call) so a live test can cancel a run in the middle (AC33).
    const slow = Number(env.MOCK_RUN_SLEEP_MS ?? 0);
    const clock: Clock = slow > 0 ? { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, slow))) } : instantClock;
    const extractor = resolveExtractor(env);
    return { fetchPage: createMockPageFetcher().fetchPage, fetchRobots: createMockRobotsFetch(), clock, ...(extractor ? { extractor } : {}) };
  }
  const key = env.FIRECRAWL_API_KEY;
  if (!key) throw new ApiError("AI_NOT_CONFIGURED", "Reading websites is not set up on this server yet. The administrator needs to add the website reader key.");
  const extractor = resolveExtractor(env);
  const batch = resolveBatchExtractor(env);
  // CR-013: every Firecrawl scrape takes a slot from the plan's rolling-minute allowance (shared with Find companies) and a 429 from Firecrawl itself
  // is retried once after a minute, so several runs started together wait for each other instead of ending "Unreachable".
  const pacer = sharedFirecrawlPacer(env);
  return {
    fetchPage: withScrapePacing(createFirecrawlFetcher({ apiKey: key, fetch: (input, init) => fetch(input, init as RequestInit) }), pacer, systemClock),
    fetchFullPage: withScrapePacing(createFirecrawlFetcher({ apiKey: key, fetch: (input, init) => fetch(input, init as RequestInit), fullPage: true }), pacer, systemClock),
    fetchRobots: ((input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) })) as FetchLike,
    clock: systemClock,
    ...(extractor ? { extractor } : {}),
    ...(batch ? { batchExtractor: batch } : {}),
  };
}
