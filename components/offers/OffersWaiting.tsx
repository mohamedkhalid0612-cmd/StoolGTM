import { LoaderCircle } from "lucide-react";
import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { Alert } from "@/components/ui/States";

/** Shown while the offers are being made. `aria-live` announces the change from "working" to "waiting for the AI step" (CR-004, development only). */
export function OffersWorking({ what, waiting }: { what: string; waiting: WaitingInfo | null }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3 rounded-card border border-line bg-card p-5">
      <p className="flex items-center gap-2 text-base font-medium text-ink">
        <LoaderCircle aria-hidden className="size-5 animate-spin text-secondary" />
        {waiting ? "Waiting for the AI step." : `Making ${what}. This takes up to a minute.`}
      </p>
      {waiting ? (
        <>
          <p className="text-sm text-muted-aa">
            Development mode: the AI step is handled by Claude Code in your IDE. Tell Claude Code: <code>process the pending AI tasks</code>. This page updates by itself when the answer is saved.
          </p>
          <p className="text-sm text-muted-aa">
            Task <code>{waiting.taskId}</code>
          </p>
          {waiting.lastError ? (
            <Alert tone="warning" title="The last answer was rejected">
              {waiting.lastError}
            </Alert>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
