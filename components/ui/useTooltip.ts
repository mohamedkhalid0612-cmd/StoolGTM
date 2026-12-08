"use client";

import { useEffect, useId, useState } from "react";

/**
 * Shared hover / focus logic for tooltips and floating labels (CR-012 elements board; WCAG 1.4.13 content on hover or focus).
 *
 *   const tip = useTooltip();
 *   <span className="relative inline-flex" {...tip.wrapperProps}>
 *     <button {...tip.triggerProps}>…</button>
 *     <FloatingPill {...tip.tooltipProps} className={tip.open ? cx("absolute z-30", tip.placement) : "sr-only"}>…</FloatingPill>
 *   </span>
 *
 * - Shows on hover and on keyboard focus; stays while the pointer is over the trigger or the tooltip (hoverable, both sit in
 *   the wrapper); Escape hides it without moving focus (dismissible); it stays until hover and focus leave (persistent).
 * - Edge flip: when it opens, the trigger's position decides whether the tooltip starts at the trigger's left edge or ends at
 *   its right edge (near the right side of the screen), and whether it opens below or above (near the bottom).
 * - `tooltipProps` holds `id` and `role="tooltip"`; the trigger points at it with `aria-describedby`. Keep the text in the
 *   DOM while closed (for example with `sr-only`) so screen readers always have it.
 *
 * Options: `width` and `height` are the tooltip's expected size in px for the flip (defaults 256 × 120).
 */
export function useTooltip({ width = 256, height = 120 }: { width?: number; height?: number } = {}) {
  const id = useId();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [alignEnd, setAlignEnd] = useState(false);
  const [above, setAbove] = useState(false);
  const open = (hover || focus) && !dismissed;

  // Escape also hides a tooltip opened by hover while the keyboard focus is somewhere else.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDismissed(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  function place(el: Element) {
    if (typeof window === "undefined") return;
    const r = el.getBoundingClientRect();
    const w = Math.min(width, window.innerWidth * 0.8);
    setAlignEnd(r.left + w > window.innerWidth - 8);
    setAbove(r.bottom + height > window.innerHeight - 8 && r.top > height);
  }

  return {
    id,
    open,
    /** Position classes for the open tooltip inside a `relative` wrapper. */
    placement: `${alignEnd ? "right-0" : "left-0"} ${above ? "bottom-full mb-1" : "top-full mt-1"}`,
    alignEnd,
    above,
    wrapperProps: {
      onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
        place(e.currentTarget);
        setHover(true);
        setDismissed(false);
      },
      onMouseLeave: () => setHover(false),
    },
    triggerProps: {
      "aria-describedby": id,
      onFocus: (e: React.FocusEvent<HTMLElement>) => {
        place(e.currentTarget);
        setFocus(true);
        setDismissed(false);
      },
      onBlur: () => setFocus(false),
    },
    tooltipProps: { id, role: "tooltip" as const },
  };
}
