import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { DevQueueBox, WorkingLine } from "@/components/icp/parts";

/**
 * Shown while a draft is being written (the same pattern as the offers page, CR-004): a spinner and one bold line. `aria-live` announces the change from
 * "writing" to "waiting for the AI step". In development the AI step waits for Claude Code, and the task number and what to tell it sit in a small grey box;
 * production never shows the box. The page may be left: the task is remembered for this tab and picked up again after a reload.
 */
export function DraftWaiting({ company, waiting }: { company: string; waiting: WaitingInfo | null }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3 rounded-[18px] bg-surface-sunken p-4 sm:p-5">
      <WorkingLine>{waiting ? "Waiting for the AI step." : `Writing a draft for ${company}. This takes up to a minute.`}</WorkingLine>
      {waiting ? <DevQueueBox taskId={waiting.taskId} lastError={waiting.lastError} /> : null}
    </div>
  );
}
