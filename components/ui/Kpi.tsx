"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { animate, useInView, useReducedMotion } from "framer-motion";
import { Check, TriangleAlert } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { changeOf, formatCount } from "@/lib/ui/chart-geometry";

/**
 * KPI figure and change chip (elements board E "KPI figure and change chip · all states"; design-direction §2.2 Numbers,
 * Motion M2).
 *
 *   <KpiLine>
 *     <KpiValue value={412} />
 *     <DeltaChip current={412} previous={358} better="up" comparedTo="5 Oct – 3 Nov" />
 *   </KpiLine>
 *
 * KpiValue
 * - 56 px (`size="lg"`) or 40 px (`size="md"`), weight 500, tabular figures, "1,284".
 * - Counts up from 0 in 0.6 s the first time it scrolls into view, only when the person allows motion; under reduced motion
 *   (or `animate={false}`) the final number shows at once. Screen readers always get the final number (the moving digits
 *   are hidden from them).
 * - `value={null}` shows "–" ("Not available" for screen readers): the number could not be loaded.
 *
 * DeltaChip
 * - "▲ 15%" or "▼ 8%" with a shape and words, never colour alone: better = check mark (green), worse = warning triangle
 *   (amber), `better="neutral"` = no shape (dark teal), for figures where up is neither good nor bad.
 * - Screen readers hear "up 15%, better than 5 Oct – 3 Nov", "down 8%, worse than …" or "up 16% compared to …".
 * - "New" when the earlier value is 0 (contract `activityChange`, pct null); "0%" for no change; "–" when the earlier value
 *   is not known (`previous` null or undefined).
 */

export function KpiLine({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cx("flex flex-wrap items-center gap-2.5", className)}>{children}</div>;
}

const VALUE_SIZES = {
  lg: "text-kpi",
  md: "text-[2.5rem] leading-none tracking-[-0.04em]",
} as const;

export function KpiValue({
  value,
  size = "lg",
  format = formatCount,
  animate: allowAnimation = true,
  unknownLabel = "Not available",
  className,
}: {
  value: number | null;
  size?: keyof typeof VALUE_SIZES;
  format?: (n: number) => string;
  animate?: boolean;
  unknownLabel?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  const inView = useInView(ref, { once: true, amount: 0.4 });
  const willCount = allowAnimation && reduce === false && value !== null && value > 0;
  const done = useRef(false);

  // Start from 0 before the first paint, so the figure does not flash its final value before counting up.
  useLayoutEffect(() => {
    if (willCount && !done.current && ref.current) ref.current.textContent = format(0);
  }, [willCount, format]);

  useEffect(() => {
    const el = ref.current;
    if (!el || value === null) return;
    if (!willCount || done.current) {
      el.textContent = format(value);
      return;
    }
    if (!inView) return;
    done.current = true;
    const controls = animate(0, value, {
      duration: 0.6,
      ease: "easeOut",
      onUpdate: (v) => {
        el.textContent = format(Math.round(v));
      },
    });
    return () => {
      controls.stop();
      el.textContent = format(value);
    };
  }, [inView, value, willCount, format]);

  const cls = cx("font-medium tabular-nums text-inherit", VALUE_SIZES[size], className);
  if (value === null) {
    return (
      <b className={cls}>
        <span aria-hidden>–</span>
        <span className="sr-only">{unknownLabel}</span>
      </b>
    );
  }
  return (
    <b className={cls}>
      <span ref={ref} aria-hidden>
        {format(value)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </b>
  );
}

type ChipTone = "better" | "worse" | "neutral";

const CHIP_TONES: Record<ChipTone, string> = {
  better: "border-success/35 text-success",
  worse: "border-warning/35 text-warning",
  neutral: "border-line-strong text-brand",
};

export function DeltaChip({
  current,
  previous,
  better = "up",
  comparedTo,
  size = "md",
  className,
}: {
  current: number | null | undefined;
  previous: number | null | undefined;
  /** Which direction is good for this figure. "neutral": up is neither good nor bad (Home choices C1 and H1). */
  better?: "up" | "down" | "neutral";
  /** The earlier period in words, as shown under the figure: "5 Oct – 3 Nov". */
  comparedTo: string;
  size?: "md" | "sm";
  className?: string;
}) {
  const c = changeOf(current, previous);
  let tone: ChipTone = "neutral";
  if ((c.kind === "up" || c.kind === "down") && better !== "neutral") tone = c.kind === better ? "better" : "worse";

  let sr: string;
  if (c.kind === "unknown") sr = "change not known";
  else if (c.kind === "new") sr = `New: none in ${comparedTo}`;
  else if (c.kind === "same") sr = `no change compared to ${comparedTo}`;
  else if (tone === "better") sr = `${c.words}, better than ${comparedTo}`;
  else if (tone === "worse") sr = `${c.words}, worse than ${comparedTo}`;
  else sr = `${c.words} compared to ${comparedTo}`;

  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-[5px] rounded-full border bg-surface font-semibold whitespace-nowrap tabular-nums",
        "shadow-[0_6px_14px_-8px_color-mix(in_srgb,var(--p-ink)_45%,transparent)]",
        size === "md" ? "h-7 px-2.5 text-[13px]" : "h-6 px-2.5 text-xs",
        CHIP_TONES[tone],
        className,
      )}
    >
      <span aria-hidden>{c.text}</span>
      {tone === "better" ? <Check aria-hidden className="size-[13px]" strokeWidth={2.6} /> : null}
      {tone === "worse" ? <TriangleAlert aria-hidden className="size-[13px]" strokeWidth={2.2} /> : null}
      <span className="sr-only">{sr}</span>
    </span>
  );
}
