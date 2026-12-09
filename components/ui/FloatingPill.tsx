import { cx } from "@/lib/ui/cx";

/**
 * The white floating label of the charts (elements board F): "22 shortlisted │ 37% of search results" on the funnel,
 * "Peak: Tue" on the dot matrix, and the look of tooltips. Fully round, 1 px line edge, soft shadow; `<b>` inside is ink,
 * the rest muted.
 *
 *   <FloatingPill><b>22</b> shortlisted <PillDivider /> <b>37%</b> of search results</FloatingPill>
 *   <FloatingPill size="sm"><span>Peak:</span> <b>Tue</b></FloatingPill>
 *
 * It only draws; position it with the parent (`absolute …`). For hover and focus behaviour (WCAG 1.4.13, edge flip) use
 * `useTooltip` and spread `tooltipProps` on it. Text inside is real text, so screen readers read it where it sits;
 * mark it `aria-hidden` when the same words are already in an accessible name or summary.
 */
const SIZES = {
  md: "px-3 py-[7px] shadow-[0_10px_24px_-12px_color-mix(in_srgb,var(--p-ink)_40%,transparent)]",
  sm: "px-[9px] py-[3px] shadow-[0_8px_18px_-10px_color-mix(in_srgb,var(--p-ink)_40%,transparent)]",
} as const;

export function FloatingPill({
  size = "md",
  className,
  children,
  ...rest
}: { size?: keyof typeof SIZES; className?: string; children: React.ReactNode } & Omit<React.HTMLAttributes<HTMLSpanElement>, "className" | "children">) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full border border-line bg-surface text-xs leading-snug whitespace-nowrap text-ink-muted [&_b]:font-bold [&_b]:text-ink",
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {children}
    </span>
  );
}

/** The thin "│" between two parts of a floating label. Decorative. */
export function PillDivider() {
  return (
    <span aria-hidden className="px-1 text-line-strong">
      │
    </span>
  );
}
