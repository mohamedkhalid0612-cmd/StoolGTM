import { useId } from "react";
import { cx } from "@/lib/ui/cx";
import { BAR_SWATCH } from "@/lib/ui/chart-palette";

/**
 * Hatched progress bar (elements board F "Hatched progress bars"; Home "Searches used", Find companies allowance,
 * ICP confidence parts, Offers 3/3).
 *
 *   <ProgressBar label="Searches used in the last 24 hours" valueText="3 of 25" value={3} max={25}
 *     ariaLabel="3 of 25 searches used in the last 24 hours. 22 left." />
 *
 * - A label line (words on the left, the figure on the right, tabular), then a 14 px round track with the hatched fill.
 * - `role="progressbar"` with `aria-valuenow / min / max`, named by a one-sentence `ariaLabel`, or else by the label line.
 * - Tones: `default` hatched dark teal, `soft` hatched jade, `warning` hatched amber (Home choice W1: always together with
 *   words such as "Few searches left", never the colour alone).
 * - `label` and `valueText` may be left out for a bare track (the words then sit elsewhere in the card).
 * - A value above 0 always shows a sliver, so "1 of 500" never looks empty.
 */
export function ProgressBar({
  value,
  max,
  label,
  valueText,
  ariaLabel,
  tone = "default",
  className,
}: {
  value: number;
  max: number;
  label?: React.ReactNode;
  valueText?: React.ReactNode;
  ariaLabel?: string;
  tone?: keyof typeof BAR_SWATCH;
  className?: string;
}) {
  const safeMax = max > 0 ? max : 1;
  const clamped = Math.min(Math.max(value, 0), safeMax);
  const pct = (clamped / safeMax) * 100;
  const width = clamped > 0 ? `max(${pct}%, 6px)` : "0%";
  const labelId = useId();
  const hasLine = !!(label || valueText);
  return (
    <div className={cx("flex min-w-0 flex-col gap-[7px]", className)}>
      {hasLine ? (
        <div id={labelId} aria-hidden={ariaLabel ? true : undefined} className="flex justify-between gap-3 text-[13.5px]">
          {label ? <span className="min-w-0 text-ink-muted">{label}</span> : <span />}
          {valueText ? <b className="shrink-0 font-semibold text-ink tabular-nums">{valueText}</b> : null}
        </div>
      ) : null}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel || !hasLine ? undefined : labelId}
        className="h-3.5 overflow-hidden rounded-full bg-surface p-0.5 shadow-[inset_0_0_0_1px_var(--p-line)]"
      >
        <div className={cx("h-full rounded-full", BAR_SWATCH[tone].className)} style={{ width }} />
      </div>
    </div>
  );
}
