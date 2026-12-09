"use client";

import type { LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { useTooltip } from "./useTooltip";

export type BadgeTone = "success" | "info" | "neutral" | "warning" | "danger";

const TONES: Record<BadgeTone, string> = {
  success: "bg-primary/10 text-primary border-primary/30",
  info: "bg-secondary/10 text-secondary border-secondary/30",
  neutral: "bg-line text-ink border-muted/50",
  warning: "bg-warning-soft text-warning border-warning/40",
  danger: "bg-danger-soft text-danger border-danger/40",
};

export interface BadgeProps {
  tone: BadgeTone;
  icon: LucideIcon;
  /** Visible text. Meaning is never carried by colour alone (NFR-A11Y-3). */
  label: string;
  /** One-line explanation: shown as a tooltip on hover and focus, and read by screen readers (aria-describedby). */
  description: string;
  className?: string;
}

/**
 * Base badge: icon + text + explanation. The explanation is always in the DOM (visually hidden until hover/focus),
 * the badge is keyboard-focusable, and Escape dismisses the tooltip (WCAG 1.4.13). Near the right edge of the screen the
 * tooltip ends at the badge's right edge instead of starting at its left edge (useTooltip edge flip; CR-012).
 */
export function Badge({ tone, icon: Icon, label, description, className }: BadgeProps) {
  const tip = useTooltip();

  return (
    <span className={cx("relative inline-flex", className)} {...tip.wrapperProps}>
      <span
        tabIndex={0}
        {...tip.triggerProps}
        className={cx("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap", TONES[tone])}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {label}
      </span>
      <span
        {...tip.tooltipProps}
        className={
          tip.open
            ? cx(
                "absolute top-full z-20 mt-1 w-64 max-w-[80vw] rounded-control border border-line bg-card p-3 text-xs leading-relaxed font-normal whitespace-normal text-ink shadow-lift",
                tip.alignEnd ? "right-0" : "left-0",
              )
            : "sr-only"
        }
      >
        {description}
      </span>
    </span>
  );
}
