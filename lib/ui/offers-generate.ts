/**
 * Starts offer generation and waits for the answer (CR-007, CR-004), like generateIcpAndWait.
 * Production answers in one request (201). In development the AI step can be a task for Claude Code (202): this function then
 * polls the task until it is done or failed and reports "waiting" so the page can tell the developer what to do.
 */
import type { GenerateOffersInput, GenerateOffersResponse } from "@/lib/contracts/offers";
import { api, ApiClientError } from "./api";
import type { WaitingInfo, WaitOptions } from "./icp-generate";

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

  const started = Date.now();
  let taskId = first.task_id;
  onWaiting?.({ taskId, message: first.message });
  for (;;) {
    await sleep(interval);
    const s = await api.getOffersTask(taskId);
    if (s.status === "done") return { icp_version: s.icp_version, offers: s.offers, warnings: s.warnings };
    if (s.status === "failed") throw new ApiClientError(422, "VALIDATION_FAILED", s.error.message);
    taskId = s.task_id;
    onWaiting?.({ taskId, message: s.message, lastError: s.last_error });
    if (Date.now() - started > maxMs) throw new ApiClientError(0, "NETWORK", "Still waiting for the AI. Ask Claude Code to process the pending AI tasks, then try again.");
  }
}
