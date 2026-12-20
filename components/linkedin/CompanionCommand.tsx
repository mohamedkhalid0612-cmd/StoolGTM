"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { Btn } from "@/components/companies/Btn";

export function CompanionCommand({ command, copyLabel = "Copy command" }: { command: string; copyLabel?: string }) {
  const [feedback, setFeedback] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFeedback("Command copied.");
    } catch {
      setFeedback("Select the command and copy it from the page.");
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 basis-56 select-all overflow-x-auto rounded-control bg-surface-sunken px-3 py-2.5 font-mono text-[13px] whitespace-pre text-ink">
          {command}
        </code>
        <Btn variant="ghost" size="sm" onClick={() => void copy()}>
          <Copy aria-hidden className="size-4" />
          {copyLabel}
        </Btn>
      </div>
      {feedback ? <p role="status" className="m-0 text-xs text-ink-muted">{feedback}</p> : null}
    </div>
  );
}
