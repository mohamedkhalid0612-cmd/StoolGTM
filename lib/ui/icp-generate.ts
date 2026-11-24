/**
 * Starts automatic ICP creation and waits for the answer (CR-003, CR-004).
 * Production answers in one request (201). In development the AI step can be a task for Claude Code (202): this
 * function then polls the task until it is done or failed, and reports "waiting" so the screen can tell the developer.
 */
import type { GenerateIcpInput, GenerateIcpResponse } from "@/lib/contracts/icp";
import { api, ApiClientError } from "./api";

export interface WaitingInfo {
  taskId: string;
  message: string;
  lastError?: string;
}

export interface WaitOptions {
  intervalMs?: number;
  maxMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export async function generateIcpAndWait(
  input: GenerateIcpInput,
  onWaiting?: (info: WaitingInfo) => void,
  opts: WaitOptions = {},
): Promise<GenerateIcpResponse> {
  const interval = opts.intervalMs ?? 3000;
  const maxMs = opts.maxMs ?? 30 * 60 * 1000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const first = await api.generateIcp(input);
  if ("icp" in first) return first;

  const started = Date.now();
  let taskId = first.task_id;
  onWaiting?.({ taskId, message: first.message });
  for (;;) {
    await sleep(interval);
    const s = await api.getIcpTask(taskId);
    if (s.status === "done") return { icp: s.icp, pages_read: s.pages_read, warnings: s.warnings };
    if (s.status === "failed") throw new ApiClientError(422, "ICP_NOT_ENOUGH_INFO", s.error.message);
    taskId = s.task_id;
    onWaiting?.({ taskId, message: s.message, lastError: s.last_error });
    if (Date.now() - started > maxMs) throw new ApiClientError(0, "NETWORK", "Still waiting for the AI. Ask Claude Code to process the pending AI tasks, then try again.");
  }
}
