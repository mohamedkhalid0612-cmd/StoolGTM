"use client";

import type { LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { useTooltip } from "./useTooltip";
import type { BadgeTone } from "./Badge";

/**
 * The status chip of the CR-012 boards (Companies, Company detail, Holds, Import): a 24 px round chip with a small icon, the
 * words and an explanation. It replaces the bordered `Badge` look in the pages this builder owns (StatusBadge, ResearchBadge,
 * ProvenanceBadge and the intake badges); `Badge.tsx` itself is left as it is for the pages that still use it.
 *
 *   <Chip tone="warning" icon={Pause} label="On hold" description="On hold. A reviewer or admin can release it." />
 *
 * - Meaning is never colour alone: every chip has an icon and words (NFR-A11Y-3).
 * - The explanation is always in the DOM (visually hidden until hover or focus); the chip is keyboard-focusable and Escape
 *   dismisses the explanation (WCAG 1.4.13). Near the right edge it opens to the left (useTooltip edge flip).
 * - A transparent 44 px strip around the chip makes the touch target tall enough without changing the 24 px look.
 */
const TONES: Record<BadgeTone, string> = {
  success: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  neutral: "bg-surface-sunken text-ink-muted",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

export interface ChipProps {
  tone: BadgeTone;
  icon: LucideIcon;
  label: string;
  description: string;
  className?: string;
}

export function Chip({ tone, icon: Icon, label, description, className }: ChipProps) {
  const tip = useTooltip();
  return (
    <span className={cx("relative inline-flex", className)} {...tip.wrapperProps}>
      <span
        tabIndex={0}
        {...tip.triggerProps}
        className={cx(
          "relative inline-flex h-6 items-center gap-[5px] rounded-full pr-[9px] pl-[7px] text-xs font-semibold whitespace-nowrap before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2 before:content-['']",
          TONES[tone],
        )}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
        {label}
      </span>
      <span
        {...tip.tooltipProps}
        className={
          tip.open
            ? cx(
                "absolute z-30 w-64 max-w-[80vw] rounded-control bg-surface p-3 text-xs leading-relaxed font-normal whitespace-normal text-ink shadow-pop border border-line",
                tip.placement,
              )
            : "sr-only"
        }
      >
        {description}
      </span>
    </span>
  );
}
