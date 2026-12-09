import { cx } from "@/lib/ui/cx";

/**
 * Grey placeholder cards while something loads (shell board row 14 "Page loading", elements board F "Loading").
 * One `role="status"` line says what is loading ("Loading…" by default, read out by screen readers); the grey blocks are
 * decoration (`aria-hidden`). They pulse gently; the pulse stops under reduced motion (globals.css).
 *
 *   <BentoSkeleton />                                          the whole page: title, 4 KPI cards, an 8 + 4 row
 *   <BentoSkeleton variant="card" label="Loading research activity…" chartHeight={150} />   inside one card
 *
 * The page variant follows the board: on phones a title, four grey tiles two by two and one card; from 1,280 px four
 * cards in a row, then an 8 / 4 pair (6 / 6 from 768 px).
 */
function Block({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cx(
        "animate-pulse rounded-[10px] bg-[linear-gradient(90deg,var(--p-surface-sunken),color-mix(in_srgb,var(--p-surface-sunken)_50%,var(--p-surface)),var(--p-surface-sunken))]",
        className,
      )}
    />
  );
}

function Status({ label }: { label: string }) {
  return (
    <p role="status" className="m-0 inline-flex items-center gap-2.5 text-sm font-medium text-ink-muted">
      <span aria-hidden className="size-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-brand" />
      {label}
    </p>
  );
}

function SkeletonCard({ className, chart }: { className?: string; chart?: string }) {
  return (
    <div aria-hidden className={cx("flex min-w-0 flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6", className)}>
      <Block className="h-4 w-[45%]" />
      <Block className="h-10 w-[35%]" />
      {chart ? <Block className={chart} /> : null}
    </div>
  );
}

export function BentoSkeleton({
  variant = "page",
  label = "Loading…",
  chartHeight = 150,
  className,
}: {
  variant?: "page" | "card";
  label?: string;
  /** Height in px of the chart block in the card variant. */
  chartHeight?: number;
  className?: string;
}) {
  if (variant === "card") {
    return (
      <div className={cx("flex min-w-0 flex-col gap-3.5", className)}>
        <Block className="h-[18px] w-[40%]" />
        <Block className="h-11 w-[28%]" />
        <div aria-hidden className="animate-pulse rounded-[10px] bg-surface-sunken" style={{ height: chartHeight }} />
        <Status label={label} />
      </div>
    );
  }
  return (
    <div className={cx("flex flex-col gap-4", className)}>
      <Status label={label} />
      <Block className="h-9 w-[150px] sm:h-11 sm:w-[220px]" />
      {/* Phones: four grey tiles, two by two, then one card. */}
      <div aria-hidden className="grid grid-cols-2 gap-2.5 md:hidden">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-sunken px-4 py-3.5">
            <Block className="h-4 w-[45%]" />
            <Block className="h-7 w-[55%]" />
          </div>
        ))}
      </div>
      <SkeletonCard className="md:hidden" chart="h-[170px]" />
      {/* From 768 px: four cards (two by two, one row from 1,280 px), then a wide and a narrow card. */}
      <div aria-hidden className="hidden gap-4 md:grid md:grid-cols-6 xl:grid-cols-12">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonCard key={i} className="md:col-span-3" />
        ))}
        <SkeletonCard className="md:col-span-6 xl:col-span-8" chart="h-[170px]" />
        <SkeletonCard className="md:col-span-6 xl:col-span-4" chart="h-[170px]" />
      </div>
    </div>
  );
}
