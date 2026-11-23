"use client";

import { useId, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";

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
 * the badge is keyboard-focusable, and Escape dismisses the tooltip (WCAG 1.4.13).
 */
export function Badge({ tone, icon: Icon, label, description, className }: BadgeProps) {
  const tipId = useId();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = (hover || focus) && !dismissed;

  return (
    <span
      className={cx("relative inline-flex", className)}
      onMouseEnter={() => {
        setHover(true);
        setDismissed(false);
      }}
      onMouseLeave={() => setHover(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape") setDismissed(true);
      }}
    >
      <span
        tabIndex={0}
        aria-describedby={tipId}
        onFocus={() => {
          setFocus(true);
          setDismissed(false);
        }}
        onBlur={() => setFocus(false)}
        className={cx("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap", TONES[tone])}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {label}
      </span>
      <span
        id={tipId}
        role="tooltip"
        className={
          open
            ? "absolute top-full left-0 z-20 mt-1 w-64 max-w-[80vw] rounded-control border border-line bg-card p-3 text-xs leading-relaxed font-normal whitespace-normal text-ink shadow-lift"
            : "sr-only"
        }
      >
        {description}
      </span>
    </span>
  );
}
