import { Search } from "lucide-react";
import type { DiscoveryRun } from "@/lib/contracts/discovery";
import { searchFunnel, signalsText, type FunnelKey } from "@/lib/ui/discovery";
import { cx } from "@/lib/ui/cx";

const SWATCH: Record<FunnelKey, string> = {
  sites: "bg-[#c9d6cd]",
  excluded: "bg-[#b0c2b8]",
  no_match: "bg-[#93aa9d]",
  duplicates: "bg-muted-aa",
  other: "bg-[#dfe7e1]",
  shortlisted: "bg-accent",
};

/** "What was searched": the searches as pills, then the server's counts as one stacked bar and a tile per number (approved preview 2026-12-03). */
export function SearchSummary({ run }: { run: Pick<DiscoveryRun, "queries" | "signals" | "counts"> }) {
  const { total, parts } = searchFunnel(run.counts);
  const signals = signalsText(run.signals);
  const tiles = [{ key: "total" as const, label: "results looked at", count: total }, ...parts];
  return (
    <section aria-labelledby="queries-h" className="space-y-4 rounded-card border border-line bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="queries-h" className="text-base font-semibold">
          What was searched
        </h2>
        <p className="text-sm text-muted-aa">
          {run.queries.length} {run.queries.length === 1 ? "search" : "searches"}
          {signals ? ` · signals: ${signals}` : ""}
        </p>
      </div>
      {run.queries.length > 0 ? (
        <ul aria-label="Searches sent" className="flex flex-wrap gap-2">
          {run.queries.map((q) => (
            <li key={`${q.industry}|${q.country}`} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-background px-3 py-1 text-[13px] break-words text-ink">
              <Search aria-hidden className="size-3.5 shrink-0 text-secondary" />
              {q.text}
            </li>
          ))}
        </ul>
      ) : null}
      {total > 0 ? (
        <div
          role="img"
          aria-label={`${total} results looked at: ${parts.map((p) => `${p.count} ${p.label}`).join(", ")}.`}
          className="flex h-4 gap-0.5 overflow-hidden rounded-full bg-line"
        >
          {parts.map((p) =>
            p.count > 0 ? <span key={p.key} className={cx("h-full", SWATCH[p.key])} style={{ flexGrow: p.count, flexBasis: 0 }} /> : null,
          )}
        </div>
      ) : null}
      <ul aria-label="What the filters removed" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
        {tiles.map((t) => {
          const kept = t.key === "shortlisted";
          return (
            <li key={t.key} className={cx("flex min-w-0 flex-col gap-0.5 rounded-xl px-4 py-3", kept ? "bg-primary text-white" : "bg-background")}>
              <span className="flex items-center gap-2 text-2xl font-bold tracking-[-0.03em]">
                {t.key !== "total" ? <span aria-hidden className={cx("size-2.5 shrink-0 rounded-[3px]", SWATCH[t.key])} /> : null}
                {t.count}
              </span>
              <span className={cx("text-[13px] leading-snug", kept ? "text-white/80" : "text-muted-aa")}>{t.label}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
