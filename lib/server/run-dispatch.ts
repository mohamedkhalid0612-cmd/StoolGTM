/**
 * Hands a queued run to whoever executes it. One interface, two implementations:
 *  - DEVELOPMENT: an in-process runner. It starts `executeRun` after the response was sent (no Edge Function needed).
 *  - PRODUCTION: puts the run on the pgmq queue through the service-role enqueue function (WS-AI migration). A pg_cron job wakes
 *    the Edge Function `research-company`, which executes it (one company per invocation).
 * `AI_PROVIDER=mock` changes only the page readers (fixture sites, instant clock), not the dispatcher.
 */
import { getExecuteRun, resolveRunDeps, type ExecuteRun, type ExecuteRunDeps } from "./execute-run";
import { ApiError } from "./errors";
import { createRunStorePort } from "./run-store";
import type { M3Store, Store } from "./store";

export interface RunJob {
  orgId: string;
  runId: string;
}

export interface RunDispatcher {
  /** Returns once the run is handed over (queued or scheduled), never when it has finished. Throws when it cannot be handed over. */
  dispatch(job: RunJob): Promise<void>;
}

/** Production: enqueue through the service-role function. A failure is reported to the caller, which marks the run. */
export function createQueueDispatcher(store: Pick<M3Store, "enqueueRun">): RunDispatcher {
  return {
    async dispatch(job) {
      await store.enqueueRun(job.orgId, job.runId);
    },
  };
}

export interface DevDispatcher extends RunDispatcher {
  /** Resolves when every run started so far has stopped (tests). */
  idle(): Promise<void>;
}

/** Development: runs the executor in this process after the response. Unexpected errors requeue the run (3 attempts at most). */
export function createDevDispatcher(
  store: Store,
  options: { executeRun?: () => ExecuteRun; deps?: () => ExecuteRunDeps; immediate?: boolean } = {},
): DevDispatcher {
  const pending = new Set<Promise<void>>();
  let scheduled = 0;
  const getRun = options.executeRun ?? getExecuteRun;
  const getDeps = options.deps ?? (() => resolveRunDeps());

  async function execute(job: RunJob): Promise<void> {
    const port = createRunStorePort(store, job.orgId, { onRequeued: (runId) => void dispatcher.dispatch({ orgId: job.orgId, runId }) });
    let deps: ExecuteRunDeps;
    try {
      deps = getDeps();
    } catch (e) {
      // The readers are not set up: end the run with a plain message instead of leaving it QUEUED forever.
      const message = e instanceof ApiError ? e.message : "Reading websites is not set up on this server.";
      if (await port.claimRun(job.runId)) {
        await port.finishRun(job.runId, { status: "FAILED", pagesFetched: 0, companyStatus: "FAILED", message, partial: false });
      }
      return;
    }
    try {
      await getRun()(job.runId, port, deps);
    } catch (e) {
      console.error("Research run failed unexpectedly:", e instanceof Error ? e.name : "unknown");
      await port.requeueOrFail(job.runId, "Something unexpected went wrong.").catch(() => false);
    }
  }

  const dispatcher: DevDispatcher = {
    async dispatch(job) {
      const start = (): Promise<void> => {
        const p: Promise<void> = execute(job)
          .catch(() => undefined)
          .finally(() => void pending.delete(p));
        pending.add(p);
        return p;
      };
      if (options.immediate) {
        await start();
        return;
      }
      // After the response: the caller returns first, the run starts on the next turn of the event loop.
      scheduled += 1;
      setTimeout(() => {
        scheduled -= 1;
        void start();
      }, 0);
    },
    async idle() {
      while (scheduled > 0 || pending.size > 0) {
        if (pending.size > 0) await Promise.all([...pending]);
        else await new Promise((r) => setTimeout(r, 1));
      }
    },
  };
  return dispatcher;
}

let override: RunDispatcher | null = null;

/** Tests replace the dispatcher. */
export function setRunDispatcher(d: RunDispatcher | null): void {
  override = d;
}

/**
 * Production enqueues; every other environment runs in process. `RUN_DISPATCHER=inprocess` forces the in-process runner on
 * purpose (live tests against a production build, single-server pilots); it only takes effect together with a development
 * AI provider (`AI_PROVIDER` mock or claude-code), so a production deployment cannot switch off the queue by accident.
 */
export function resolveRunDispatcher(store: Store, env: Record<string, string | undefined> = process.env): RunDispatcher {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const forceInProcess = env.RUN_DISPATCHER === "inprocess" && (provider === "mock" || provider === "claude-code");
  return env.NODE_ENV === "production" && !forceInProcess ? createQueueDispatcher(store) : devDispatcherFor(store);
}

// One in-process dispatcher per server process (Next may reload modules in development; the cache lives on globalThis).
const g = globalThis as unknown as { __stoolDevDispatcher?: DevDispatcher };
function devDispatcherFor(store: Store): DevDispatcher {
  g.__stoolDevDispatcher ??= createDevDispatcher(store);
  return g.__stoolDevDispatcher;
}
