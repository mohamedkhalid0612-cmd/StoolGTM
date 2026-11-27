/**
 * Starts offer generation and waits for the answer (CR-007, CR-004), like generateIcpAndWait.
 * Production answers in one request (201). In development the AI step can be a task for Claude Code (202): this function then
 * polls the task until it is done or failed and reports "waiting" so the page can tell the developer what to do.
 */
import type { GenerateOffersInput, GenerateOffersResponse } from "@/lib/contracts/offers";
import { api, ApiClientError } from "./api";
import type { WaitingInfo, WaitOptions } from "./icp-generate";

const KEY = "offers-pending-task";
/** The task being waited for survives a page reload (session only), so a reload does not start a second request and spend another daily attempt. */
export const pendingOffersTask = (): string | null => {
  try {
    return globalThis.sessionStorage?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
};
const rememberTask = (id: string | null): void => {
  try {
    if (id) globalThis.sessionStorage?.setItem(KEY, id);
    else globalThis.sessionStorage?.removeItem(KEY);
  } catch {
    /* storage may be unavailable: the page still works, it just cannot resume after a reload */
  }
};

export async function generateOffersAndWait(
  input: GenerateOffersInput,
  onWaiting?: (info: WaitingInfo) => void,
  opts: WaitOptions = {},
): Promise<GenerateOffersResponse> {
  const interval = opts.intervalMs ?? 3000;
  const maxMs = opts.maxMs ?? 30 * 60 * 1000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const first = await api.generateOffers(input);
  if ("offers" in first) return first;
  return pollOffersTask(first.task_id, first.message, onWaiting, { interval, maxMs, sleep });
}

/** Polls a task until it is done or failed. Also used to resume after a reload (`resumeOffersTask`). */
async function pollOffersTask(
  firstId: string,
  firstMessage: string,
  onWaiting: ((info: WaitingInfo) => void) | undefined,
  o: { interval: number; maxMs: number; sleep: (ms: number) => Promise<void> },
): Promise<GenerateOffersResponse> {
  const started = Date.now();
  let taskId = firstId;
  rememberTask(taskId);
  onWaiting?.({ taskId, message: firstMessage });
  try {
    for (;;) {
      await o.sleep(o.interval);
      const s = await api.getOffersTask(taskId);
      if (s.status === "done") return { icp_version: s.icp_version, offers: s.offers, warnings: s.warnings };
      if (s.status === "failed") throw new ApiClientError(422, "VALIDATION_FAILED", s.error.message);
      taskId = s.task_id;
      onWaiting?.({ taskId, message: s.message, lastError: s.last_error });
      if (Date.now() - started > o.maxMs) throw new ApiClientError(0, "NETWORK", "Still waiting for the AI. Ask Claude Code to process the pending AI tasks, then try again.");
    }
  } finally {
    rememberTask(null); // done, failed or given up: nothing to resume
  }
}

/** Picks up the task a reload interrupted, or returns null when there is none. A task that no longer exists (404) is forgotten. */
export async function resumeOffersTask(onWaiting?: (info: WaitingInfo) => void, opts: WaitOptions = {}): Promise<GenerateOffersResponse | null> {
  const id = pendingOffersTask();
  if (!id) return null;
  const interval = opts.intervalMs ?? 3000;
  const maxMs = opts.maxMs ?? 30 * 60 * 1000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  try {
    return await pollOffersTask(id, "Waiting for the AI step.", onWaiting, { interval, maxMs, sleep });
  } catch (e) {
    if (e instanceof ApiClientError && (e.status === 404 || e.status === 422)) return null; // the task is gone or failed: back to a normal page
    throw e;
  }
}
