import type { LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

/**
 * A small round chip with a word on it (the board's `.chip`). The component library's Pill has the jade, green and amber tones only; the Find companies
 * board also needs a grey one ("Removed"), a red one (on the do-not-contact list) and a blue one ("From you"), so this lives here. The words carry the
 * meaning; an icon is decoration.
 *
 *   <Chip tone="neutral">Removed</Chip>
 *   <Chip tone="info" icon={User}>From you</Chip>
 *   <Chip tone="danger" wrap>On your do-not-contact list, added but not researched</Chip>    long words wrap onto lines
 */
const TONES = {
  accent: "bg-accent-soft text-brand",
  info: "bg-info-soft text-info",
  ok: "bg-success-soft text-success",
  warn: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  neutral: "bg-surface-sunken text-ink-muted",
} as const;

export type ChipTone = keyof typeof TONES;

export function Chip({ tone = "accent", icon: Icon, wrap = false, children, className }: { tone?: ChipTone; icon?: LucideIcon; wrap?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-[5px] text-xs font-semibold",
        wrap ? "min-h-6 rounded-xl px-2.5 py-[3px] leading-snug" : "h-6 rounded-full px-[9px] whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {Icon ? <Icon aria-hidden className="size-[13px] shrink-0" /> : null}
      {children}
    </span>
  );
}
