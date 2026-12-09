import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { DevQueueBox, WorkingLine } from "@/components/icp/parts";

/**
 * Shown while the offers are being made (board "Making the first three offers"): a white card with a spinner and one bold line. `aria-live` announces
 * the change from "working" to "waiting for the AI step". In development the AI step waits for Claude Code, and the task number and what to tell it
 * sit in a small grey box (Offers choice W1; CR-004). Production never shows the box.
 */
export function OffersWorking({ what, waiting }: { what: string; waiting: WaitingInfo | null }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-card sm:p-6">
      <WorkingLine>{waiting ? "Waiting for the AI step." : `Making ${what}. This takes up to a minute.`}</WorkingLine>
      {waiting ? <DevQueueBox taskId={waiting.taskId} lastError={waiting.lastError} /> : null}
    </div>
  );
}
