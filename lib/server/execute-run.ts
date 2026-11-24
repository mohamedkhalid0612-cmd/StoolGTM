/**
 * The seam between the backend and the portable executor `executeRun` (lib/research/run-executor.ts, written in parallel by WS-AI).
 *
 * Until that file is merged, `executeRun` below is a small STAND-IN that claims the run and ends it FAILED with a plain message,
 * so nothing ever pretends to have researched a company. The coordinator joins the two at merge time: replace the body of
 * `defaultExecuteRun` with a call to the real `executeRun(runId, store, deps)` (one line) and adapt `ExecuteRunDeps` if its
 * signature differs. Nothing else in the backend knows about the executor.
 *
 * Page readers (`resolveRunDeps`): AI_PROVIDER=mock uses the fixture sites and the instant clock (offline, no real traffic);
 * otherwise real Firecrawl (basic proxy, own wrapper) when FIRECRAWL_API_KEY is set.
 */
import type { RunStorePort } from "@/lib/contracts";
import { createFirecrawlFetcher, type PageFetcher } from "@/lib/research/fetch/firecrawl";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { systemClock, type Clock } from "@/lib/research/rate-limit";
import type { FetchLike } from "@/lib/research/robots";
import { ApiError } from "./errors";

/** What the executor needs besides the store: the page reader, the robots reader and the clock. */
export interface ExecuteRunDeps {
  fetchPage: PageFetcher;
  fetchRobots: FetchLike;
  clock: Clock;
}

export type ExecuteRun = (runId: string, store: RunStorePort, deps: ExecuteRunDeps) => Promise<void>;

/** STAND-IN until WS-AI's `lib/research/run-executor.ts` is merged. See the file header. */
export const defaultExecuteRun: ExecuteRun = async (runId, store) => {
  const claimed = await store.claimRun(runId);
  if (!claimed) return;
  await store.appendLog(runId, { event: "executor_not_installed", details: { note: "stand-in executor" } });
  await store.finishRun(runId, {
    status: "FAILED",
    pagesFetched: 0,
    companyStatus: "FAILED",
    message: "The research engine is not installed on this server yet, so nothing was read.",
    partial: false,
  });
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
  if (provider === "mock" && env.NODE_ENV !== "production") {
    return { fetchPage: createMockPageFetcher().fetchPage, fetchRobots: createMockRobotsFetch(), clock: instantClock };
  }
  const key = env.FIRECRAWL_API_KEY;
  if (!key) throw new ApiError("AI_NOT_CONFIGURED", "Reading websites is not set up on this server yet. The administrator needs to add the website reader key.");
  return {
    fetchPage: createFirecrawlFetcher({ apiKey: key, fetch: (input, init) => fetch(input, init as RequestInit) }),
    fetchRobots: ((input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) })) as FetchLike,
    clock: systemClock,
  };
}
