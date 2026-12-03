import { Check } from "lucide-react";
import type { Candidate } from "@/lib/contracts/discovery";
import { CRITERIA_FILTERS, criterionCounts, type CriterionFilterKey } from "@/lib/ui/discovery";
import { cx } from "@/lib/ui/cx";

/**
 * Filter by your criteria, as toggle tiles with a match bar each (approved preview 2026-12-03). View only: it never removes a company.
 * Each tile is a real checkbox so keyboards and screen readers get the same control as before.
 */
export function CriteriaFilter({
  candidates,
  value,
  onChange,
}: {
  candidates: readonly Pick<Candidate, "fit">[];
  value: readonly CriterionFilterKey[];
  onChange: (next: CriterionFilterKey[]) => void;
}) {
  const counts = criterionCounts(candidates);
  const total = candidates.length;
  return (
    <fieldset className="min-w-0 space-y-3 rounded-card border border-line bg-card p-4">
      <legend className="float-left w-full text-sm font-semibold text-ink">
        Filter by your criteria{" "}
        <span className="font-normal text-muted-aa">· shows companies that match every ticked one. Confirming still uses every company you kept.</span>
      </legend>
      <div className="clear-both grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {CRITERIA_FILTERS.map((f) => {
          const on = value.includes(f.key);
          const n = counts[f.key];
          const pct = total > 0 ? Math.round((n / total) * 100) : 0;
          return (
            <label
              key={f.key}
              className={cx(
                "flex min-w-0 cursor-pointer flex-col gap-2 rounded-2xl border px-3.5 py-3 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-secondary",
                on ? "border-primary bg-primary text-white" : "border-line bg-card text-ink hover:border-secondary",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                onChange={(e) => onChange(e.target.checked ? [...value, f.key] : value.filter((k) => k !== f.key))}
              />
              <span className="flex items-center gap-2 text-sm font-semibold">
                <span aria-hidden className={cx("flex size-4.5 shrink-0 items-center justify-center rounded-md border-[1.5px]", on ? "border-accent bg-accent" : "border-[#c9d6cd]")}>
                  {on ? <Check className="size-3 text-primary" strokeWidth={3.5} /> : null}
                </span>
                {f.label}
              </span>
              <span aria-hidden className={cx("h-1.5 overflow-hidden rounded-full", on ? "bg-white/20" : "bg-line")}>
                <span className={cx("block h-full rounded-full", on ? "bg-accent" : "bg-secondary")} style={{ width: `${pct}%` }} />
              </span>
              <span className={cx("text-xs", on ? "text-white/80" : "text-muted-aa")}>
                {n} of {total} match
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
