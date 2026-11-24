/**
 * The seam between the backend and the portable executor `executeRun` (lib/research/run-executor.ts, written in parallel by WS-AI).
 *
 * Joined to the real executor by the coordinator when both PRs were merged. Nothing else in the backend knows about the executor.
 *
 * Page readers (`resolveRunDeps`): AI_PROVIDER=mock uses the fixture sites and the instant clock (offline, no real traffic);
 * otherwise real Firecrawl (basic proxy, own wrapper) when FIRECRAWL_API_KEY is set.
 */
import type { RunStorePort } from "@/lib/contracts";
import { createFirecrawlFetcher, type PageFetcher } from "@/lib/research/fetch/firecrawl";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { systemClock, type Clock } from "@/lib/research/rate-limit";
import type { FetchLike } from "@/lib/research/robots";
import { executeRun as realExecuteRun } from "@/lib/research/run-executor";
import { ApiError } from "./errors";

/** What the executor needs besides the store: the page reader, the robots reader and the clock. */
export interface ExecuteRunDeps {
  fetchPage: PageFetcher;
  fetchRobots: FetchLike;
  clock: Clock;
}

export type ExecuteRun = (runId: string, store: RunStorePort, deps: ExecuteRunDeps) => Promise<void>;

/** The real portable executor (lib/research/run-executor.ts, WS-AI), used in development by the in-process dispatcher (joined by the coordinator at the M3 merge). */
export const defaultExecuteRun: ExecuteRun = async (runId, store, deps) => {
  await realExecuteRun(runId, store, deps);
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
    return { fetchPage: createMockPageFetcher().fetchPage, fetchRobots: createMockRobotsFetch(), clock };
  }
  const key = env.FIRECRAWL_API_KEY;
  if (!key) throw new ApiError("AI_NOT_CONFIGURED", "Reading websites is not set up on this server yet. The administrator needs to add the website reader key.");
  return {
    fetchPage: createFirecrawlFetcher({ apiKey: key, fetch: (input, init) => fetch(input, init as RequestInit) }),
    fetchRobots: ((input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) })) as FetchLike,
    clock: systemClock,
  };
}
