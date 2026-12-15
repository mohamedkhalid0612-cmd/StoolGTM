/**
 * Starts a draft and waits for the answer (M5, CR-004), like generateOffersAndWait.
 * Production answers in one request (201 with the draft). In development the AI step can be a task for Claude Code (202): this function then polls
 * GET /api/drafts/generate/[taskId] until it is `done` or `failed` and reports "waiting" so the page can tell the developer what to do.
 * A draft that failed its checks twice comes back `done` with state NEEDS_RESOLUTION: the caller shows it as needing a person, never as ready.
 *
 * CR-015 phase D: a follow-up message is asked for with POST /api/drafts/follow-up and answers the same way (201 or 202); it polls the same route.
 * `requestFollowUpAndWait`, `pendingFollowUpTask` and `resumeFollowUpTask` are the follow-up twins of the three functions above, keyed by the sent first
 * message (`OutreachMessageView.id`) instead of the company.
 */
import type { DraftView } from "@/lib/contracts/draft";
import { ApiClientError } from "./api";
import { followUpApi } from "./api-followup";
import { draftsApi } from "./api-m5";
import type { WaitingInfo, WaitOptions } from "./icp-generate";

const KEY = (companyId: string) => `draft-pending-task:${companyId}`;
/** A follow-up task is kept under the sent first message it was asked for (CR-015 phase D), so it never mixes with a first draft of the same company. */
const FOLLOW_UP_KEY = (outreachId: string) => `follow-up-pending-task:${outreachId}`;

const readTask = (key: string): string | null => {
  try {
    return globalThis.sessionStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

/** The task being waited for survives a page reload (session only), so a reload does not start a second draft for the same company. */
export const pendingDraftTask = (companyId: string): string | null => readTask(KEY(companyId));

/** The same for a follow-up: the task waiting for the sent first message with this id, or null. */
export const pendingFollowUpTask = (outreachId: string): string | null => readTask(FOLLOW_UP_KEY(outreachId));

const rememberTask = (key: string, id: string | null): void => {
  try {
    if (id) globalThis.sessionStorage?.setItem(key, id);
    else globalThis.sessionStorage?.removeItem(key);
  } catch {
    /* storage may be unavailable: the page still works, it just cannot resume after a reload */
  }
};

type Pace = { interval: number; maxMs: number; sleep: (ms: number) => Promise<void> };

const pace = (opts: WaitOptions): Pace => ({
  interval: opts.intervalMs ?? 3000,
  maxMs: opts.maxMs ?? 30 * 60 * 1000,
  sleep: opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
});

export async function generateDraftAndWait(companyId: string, onWaiting?: (info: WaitingInfo) => void, opts: WaitOptions = {}): Promise<DraftView> {
  const first = await draftsApi.generate(companyId);
  if ("segments" in first) return first;
  return pollDraftTask(KEY(companyId), first.task_id, first.message, onWaiting, pace(opts));
}

/** Asks for the follow-up of a sent first message and waits for the draft (201 at once, or the development queue). A refusal is an ApiClientError with the server's sentence. */
export async function requestFollowUpAndWait(outreachId: string, onWaiting?: (info: WaitingInfo) => void, opts: WaitOptions = {}): Promise<DraftView> {
  const first = await followUpApi.request(outreachId);
  if ("segments" in first) return first;
  return pollDraftTask(FOLLOW_UP_KEY(outreachId), first.task_id, first.message, onWaiting, pace(opts));
}

/** Polls a task until it is done or failed. Also used to resume after a reload (`resumeDraftTask`, `resumeFollowUpTask`). `key` is where the task id is remembered. */
async function pollDraftTask(key: string, firstId: string, firstMessage: string, onWaiting: ((info: WaitingInfo) => void) | undefined, o: Pace): Promise<DraftView> {
  const started = Date.now();
  let taskId = firstId;
  rememberTask(key, taskId);
  onWaiting?.({ taskId, message: firstMessage });
  try {
    for (;;) {
      await o.sleep(o.interval);
      const s = await draftsApi.getTask(taskId);
      if (s.status === "done") return s.draft;
      if (s.status === "failed") throw new ApiClientError(422, "VALIDATION_FAILED", s.error.message);
      taskId = s.task_id;
      onWaiting?.({ taskId, message: s.message, lastError: s.last_error });
      if (Date.now() - started > o.maxMs) throw new ApiClientError(0, "NETWORK", "Still waiting for the AI. Ask Claude Code to process the pending AI tasks, then try again.");
    }
  } finally {
    rememberTask(key, null); // done, failed or given up: nothing to resume
  }
}

/** Picks up a remembered task, or returns null when there is none. A task that no longer exists (404) or failed (422) is forgotten. */
async function resumeTask(key: string, onWaiting: ((info: WaitingInfo) => void) | undefined, opts: WaitOptions): Promise<DraftView | null> {
  const id = readTask(key);
  if (!id) return null;
  try {
    return await pollDraftTask(key, id, "Waiting for the AI step.", onWaiting, pace(opts));
  } catch (e) {
    if (e instanceof ApiClientError && (e.status === 404 || e.status === 422)) return null;
    throw e;
  }
}

/** Picks up the task a reload interrupted, or returns null when there is none. A task that no longer exists (404) or failed (422) is forgotten. */
export function resumeDraftTask(companyId: string, onWaiting?: (info: WaitingInfo) => void, opts: WaitOptions = {}): Promise<DraftView | null> {
  return resumeTask(KEY(companyId), onWaiting, opts);
}

/** The same for a follow-up task. */
export function resumeFollowUpTask(outreachId: string, onWaiting?: (info: WaitingInfo) => void, opts: WaitOptions = {}): Promise<DraftView | null> {
  return resumeTask(FOLLOW_UP_KEY(outreachId), onWaiting, opts);
}
