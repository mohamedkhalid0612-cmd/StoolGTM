import { CircleCheck, CircleX, Clock } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { importStatusKind, type ImportStatusKind } from "@/lib/ui/import-view";
import { IMPORT_STATUS_SENTENCE } from "@/lib/ui/status-text";
import type { ImportSummary } from "@/lib/contracts/company";

/**
 * An import's status as a chip with a shape and words, never colour alone (Import choices S1 and V2): Completed, Failed, or
 * Not finished (still running, or its request stopped before it could record an end).
 *
 *   <ImportStatusChip status={import.status} />                       shown as an inline chip
 *   <ImportStatusChip status={s} className="hidden md:inline-flex" />   `className` replaces the display class (default `inline-flex`)
 */
const KINDS: Record<ImportStatusKind, { label: string; box: string; icon: typeof CircleCheck }> = {
  completed: { label: "Completed", box: "bg-success-soft text-success", icon: CircleCheck },
  failed: { label: "Failed", box: "bg-danger-soft text-danger", icon: CircleX },
  unfinished: { label: "Not finished", box: "bg-info-soft text-info", icon: Clock },
};

export function ImportStatusChip({ status, className }: { status: ImportSummary["status"]; className?: string }) {
  const k = KINDS[importStatusKind(status)];
  const Icon = k.icon;
  const sentence = IMPORT_STATUS_SENTENCE[importStatusKind(status)];
  return (
    <span title={sentence} className={cx("h-6 items-center gap-[5px] rounded-full pr-[9px] pl-[7px] text-xs font-semibold whitespace-nowrap", k.box, className ?? "inline-flex")}>
      <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
      {k.label}
      <span className="sr-only">. {sentence}</span>
    </span>
  );
}
