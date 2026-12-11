import { CircleCheck, CircleDashed, CircleMinus, Hourglass, TriangleAlert, type LucideIcon } from "lucide-react";
import type { DraftPersonaSummary } from "@/lib/contracts/draft";
import { cx } from "@/lib/ui/cx";
import { queueChipOf, type ChipIcon, type ChipTone } from "./persona-model";

const TONES: Record<ChipTone, string> = {
  success: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  neutral: "bg-surface-sunken text-ink-muted",
  warning: "bg-warning-soft text-warning",
};

const ICONS: Record<ChipIcon, LucideIcon> = { high: CircleCheck, medium: CircleMinus, low: TriangleAlert, pending: Hourglass, none: CircleDashed };

/**
 * The persona-score chip on a queue row (CR-014): "Confidence: Medium, 78 out of 100", "Scoring in progress" or "Not scored yet". Nothing at all when the
 * answer carries no `persona` (an answer from before CR-014). The words say it all; the icon and the tone only repeat them, so meaning is never colour alone.
 * It is plain text in the row, not a control: no tab stop and no pop-up, and it never changes the row's flags, counts or order. Advisory only.
 */
export function PersonaChip({ persona, className }: { persona: DraftPersonaSummary | null | undefined; className?: string }) {
  const chip = queueChipOf(persona);
  if (!chip) return null;
  const Icon = ICONS[chip.icon];
  return (
    <span className={cx("inline-flex max-w-full items-center gap-[5px] rounded-2xl py-[3px] pr-[9px] pl-[7px] text-xs leading-snug font-semibold [overflow-wrap:anywhere]", TONES[chip.tone], className)}>
      <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
      {chip.text}
    </span>
  );
}
