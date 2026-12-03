import { cx } from "@/lib/ui/cx";

/** One part of a stacked bar or a stat tile. `swatch` is a background class (e.g. "bg-accent"). */
export type StatPart = { key: string; label: string; count: number; swatch?: string; highlight?: boolean; tone?: "warning"; /** Shown instead of the count, e.g. "3/3". */ display?: React.ReactNode };

/** Horizontal stacked bar. Parts with 0 are skipped. Shown to screen readers as one sentence. */
export function StackedBar({ parts, label, className }: { parts: readonly StatPart[]; label: string; className?: string }) {
  const total = parts.reduce((n, p) => n + p.count, 0);
  if (total === 0) return null;
  return (
    <div role="img" aria-label={`${label}: ${parts.filter((p) => p.count > 0).map((p) => `${p.count} ${p.label}`).join(", ")}.`} className={cx("flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-line", className)}>
      {parts.map((p) => (p.count > 0 ? <span key={p.key} className={cx("h-full", p.swatch ?? "bg-secondary")} style={{ flexGrow: p.count, flexBasis: 0 }} /> : null))}
    </div>
  );
}

/** A small number tile. `highlight` is the dark green tile for the one number that matters most. */
export function StatTile({ part, value, onClick, pressed }: { part: StatPart; value?: React.ReactNode; onClick?: () => void; pressed?: boolean }) {
  const dark = part.highlight || pressed;
  const body = (
    <>
      <span className="flex items-center gap-2 text-[1.375rem] leading-tight font-bold tracking-[-0.03em]">
        {part.swatch ? <span aria-hidden className={cx("size-2.5 shrink-0 rounded-[3px]", part.swatch)} /> : null}
        {value ?? part.display ?? part.count.toLocaleString("en-GB")}
      </span>
      <span className={cx("text-[13px] leading-snug", dark ? "text-white/80" : "text-muted-aa")}>{part.label}</span>
    </>
  );
  const cls = cx(
    "flex min-w-0 flex-col gap-0.5 rounded-xl px-3.5 py-3 text-left",
    dark ? "bg-primary text-white" : part.tone === "warning" ? "bg-warning-soft text-ink" : "bg-background text-ink",
  );
  return onClick ? (
    <button type="button" aria-pressed={pressed} onClick={onClick} className={cx(cls, "border border-transparent transition-colors hover:border-secondary")}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** A summary card: small caps title, an optional stacked bar, and a tile per part (parts with 0 are kept so the numbers stay readable). */
export function SummaryCard({ title, parts, bar = false, barLabel, className }: { title: string; parts: readonly StatPart[]; bar?: boolean; barLabel?: string; className?: string }) {
  return (
    <section aria-label={title} className={cx("space-y-3 rounded-card border border-line bg-card p-5", className)}>
      <h2 className="text-xs font-semibold tracking-[0.06em] text-muted-aa uppercase">{title}</h2>
      {bar ? <StackedBar parts={parts} label={barLabel ?? title} /> : null}
      <StatGrid>
        {parts.map((p) => (
          <StatTile key={p.key} part={p} />
        ))}
      </StatGrid>
    </section>
  );
}

/** Responsive grid for stat tiles. */
export function StatGrid({ children, className, label }: { children: React.ReactNode; className?: string; label?: string }) {
  return (
    <div role={label ? "group" : undefined} aria-label={label} className={cx("grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))]", className)}>
      {children}
    </div>
  );
}
